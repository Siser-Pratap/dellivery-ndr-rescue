const REFRESH_MS = 2500;
const $ = (id) => document.getElementById(id);
const token = location.hash.slice(1);

// The Hindi, Hinglish and Tamil still need a check by a native speaker.
const WORDS = {
  en: {
    title: "Your {brand} order", write: "Write a message", send: "Send", sending: "Sending…", retry: "Not sent. Try again",
    offline: "No connection. Trying again.", slow: "Please wait a minute before sending more.", stopped: "You won't get any more messages here.", ended: "This chat has ended.",
  },
  hi: {
    title: "आपका {brand} ऑर्डर", write: "मैसेज लिखें", send: "भेजें", sending: "भेजा जा रहा है…", retry: "नहीं भेजा गया। दोबारा भेजें",
    offline: "इंटरनेट नहीं है। फिर कोशिश हो रही है।", slow: "कृपया एक मिनट रुककर भेजें।", stopped: "अब आपको यहाँ कोई मैसेज नहीं आएगा।", ended: "यह चैट समाप्त हो गई है।",
  },
  hinglish: {
    title: "Aapka {brand} order", write: "Message likhein", send: "Bhejein", sending: "Bheja ja raha hai…", retry: "Nahi bheja gaya. Dobara bhejein",
    offline: "Internet nahi hai. Phir koshish ho rahi hai.", slow: "Please ek minute rukkar bhejein.", stopped: "Ab aapko yahan koi message nahi aayega.", ended: "Yeh chat khatam ho gayi hai.",
  },
  ta: {
    title: "உங்கள் {brand} ஆர்டர்", write: "செய்தியை எழுதுங்கள்", send: "அனுப்பு", sending: "அனுப்பப்படுகிறது…", retry: "அனுப்பப்படவில்லை. மீண்டும் அனுப்பு",
    offline: "இணைப்பு இல்லை. மீண்டும் முயற்சிக்கிறோம்.", slow: "ஒரு நிமிடம் கழித்து அனுப்புங்கள்.", stopped: "இனி இங்கே உங்களுக்குச் செய்திகள் வராது.", ended: "இந்த உரையாடல் முடிந்தது.",
  },
};

let words = WORDS.en;
let chat = null;
let opened = false;
let ended = false;
let status = "";
/** Messages the server hasn't confirmed yet: { id, text, failed }. */
let outbox = [];
let sending = false;

async function api(path, body) {
  const response = await fetch(`/api/chat${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }) },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw Object.assign(new Error("Request failed"), { status: response.status });
  return response.json();
}

const time = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit" });

// Message text only ever goes in through textContent, never as HTML.
function bubble(className, text, note) {
  const item = document.createElement("li");
  item.className = className;
  item.textContent = text;
  if (note) item.append(Object.assign(document.createElement("small"), { textContent: note }));
  return item;
}

// Keeps the newest message in view, unless the reader has scrolled up.
let following = true;
let size = "";
const sizeOf = (log) => `${log.scrollHeight} ${log.clientHeight}`;
function toEnd() {
  const log = $("log");
  if (following) log.scrollTop = log.scrollHeight;
  size = sizeOf(log);
}
$("log").onscroll = ({ target }) => {
  // New messages or a change of layout also move the list. Only the reader's own scrolling counts.
  if (sizeOf(target) !== size) return toEnd();
  following = target.scrollHeight - target.scrollTop - target.clientHeight < 60;
};
new ResizeObserver(toEnd).observe($("log"));

let shown = "";
function show() {
  if (!chat) {
    $("status").textContent = status;
    return;
  }
  words = WORDS[chat.language] ?? WORDS.en;
  document.documentElement.lang = chat.language === "hinglish" ? "hi-Latn" : chat.language;
  const title = words.title.replace("{brand}", () => chat.brand);
  document.title = title;
  $("brand").textContent = title;
  $("text").placeholder = words.write;
  $("text").setAttribute("aria-label", words.write);
  $("send").textContent = words.send;
  $("composer").hidden = !chat.canWrite;
  $("status").textContent = chat.canWrite ? (words[status] ?? "") : chat.ended ? words.ended : words.stopped;

  const key = JSON.stringify([chat, outbox]);
  if (key === shown) return;
  shown = key;
  const log = $("log");
  const items = chat.messages.map(({ from, text, at }) => bubble(from, text, time.format(at)));
  for (const { text, failed } of outbox) items.push(bubble("customer waiting", text, failed ? "" : words.sending));
  if (chat.working && !outbox.length) items.push(bubble("us waiting", "…"));
  if (outbox.some(({ failed }) => failed)) {
    const button = Object.assign(document.createElement("button"), { type: "button", textContent: words.retry });
    button.onclick = () => {
      for (const message of outbox) message.failed = false;
      void flush();
    };
    const item = document.createElement("li");
    item.className = "retry";
    item.append(button);
    items.push(item);
  }
  log.replaceChildren(...items);
  if (outbox.length) following = true;
  toEnd();
}

function update(next) {
  // Replies can arrive out of order. The conversation only ever grows, so keep the longest.
  if (chat && !next.ended && next.messages.length < chat.messages.length) return;
  chat = next;
  const arrived = new Set(chat.messages.map(({ id }) => id));
  outbox = outbox.filter(({ id }) => !arrived.has(id));
}

/** Sends waiting messages one at a time, in order. */
async function flush() {
  if (sending) return;
  sending = true;
  status = "";
  show();
  while (outbox.length && !outbox[0].failed) {
    const message = outbox[0];
    try {
      update(await api("/messages", { id: message.id, text: message.text }));
      // Normally already removed by the update.
      outbox = outbox.filter(({ id }) => id !== message.id);
    } catch (error) {
      // The same id goes with a retry, so a message that did arrive isn't handled twice.
      for (const waiting of outbox) waiting.failed = true;
      if (error.status === 429) status = "slow";
    }
    show();
  }
  sending = false;
}

async function refresh() {
  if (ended) return;
  try {
    update(await (opened ? api("") : api("/open", {})));
    opened = true;
    if (status === "offline") status = "";
  } catch (error) {
    if (error.status === 404) {
      ended = true;
      chat = null;
      status = "This link isn't valid. Please check that you opened the whole link.";
    } else status = chat ? "offline" : WORDS.en.offline;
  }
  show();
}

$("composer").onsubmit = (event) => {
  event.preventDefault();
  const text = $("text").value.trim();
  if (!text) return;
  $("text").value = "";
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  outbox.push({ id, text, failed: outbox.some(({ failed }) => failed) });
  show();
  void flush();
};
$("text").onkeydown = (event) => {
  // While a word is being composed, as in Hindi or Tamil keyboards, Enter accepts the word.
  if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
  event.preventDefault();
  $("composer").requestSubmit();
};

window.addEventListener("hashchange", () => location.reload());
document.addEventListener("visibilitychange", () => document.hidden || void refresh());
setInterval(() => document.hidden || void refresh(), REFRESH_MS);
void refresh();
