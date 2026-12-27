const REFRESH_MS = 3000;
const $ = (id) => document.getElementById(id);

const FAILURES = {
  CUSTOMER_NOT_REACHABLE: "Not reachable",
  FUTURE_DELIVERY_REQUESTED: "Asked for a later day",
  COD_NOT_READY: "Cash not ready",
  ADDRESS_ISSUE: "Address problem",
  CUSTOMER_REFUSED: "Refused at the door",
};
const LANGUAGES = { en: "English", hi: "Hindi", hinglish: "Hinglish", ta: "Tamil" };
const CHECK_TMS = "It may already be there, so check the TMS before entering it again.";
const DESK_REASONS = {
  no_reply: ["No reply", "The customer didn't reply, even to a reminder."],
  not_understood: ["Not understood", "The agent couldn't work out what the customer wants."],
  different_city: ["New city", "The new pincode is in a different area from the old address."],
  pincode_check_failed: ["Pincode not checked", "The TMS couldn't say whether we deliver to the new pincode."],
  pincode_not_accepted: ["Pincode problem", "The customer sent three pincodes we can't use."],
  wrote_after_close: ["Wrote again", "The customer wrote again after the conversation was finished."],
  address_changed_again: ["Address changed again", "The customer sent another address after confirming one."],
  taken_over: ["Taken over", "The desk stepped in."],
  reattempt_not_saved: ["Re-attempt not saved", `The TMS didn't confirm the re-attempt. ${CHECK_TMS}`],
  address_not_saved: ["Address not saved", `The TMS didn't confirm the new address. ${CHECK_TMS}`],
  prepaid_not_saved: ["Payment not saved", `The TMS didn't confirm the switch to online payment. ${CHECK_TMS}`],
  rto_not_saved: ["Return not saved", `The TMS didn't confirm the return. ${CHECK_TMS}`],
  opt_out_not_saved: ["Opt-out not saved", "The customer said STOP, but the TMS didn't record it. Record it there now."],
};

let me = "";
let guest = false;
let filter = "desk";
let filterChosen = false;
let selected = null;
let current = null;
let busy = false;
const drafts = new Map();

// Customer text only ever goes in through textContent, never as HTML.
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function api(path, body, resource = "conversations") {
  const response = await fetch(`/api/${resource}${path}`, body && {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  // Signed out, or the server restarted.
  if (response.status === 401) location.href = "/";
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function showError(error) {
  $("error").hidden = !error;
  $("error").textContent = !error ? "" : error instanceof TypeError ? "Can't reach the server. Retrying." : error.message;
}

const clock = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const dayAndClock = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const dayOnly = new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const istDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });
const time = (at) => (istDay.format(at) === istDay.format(Date.now()) ? clock : dayAndClock).format(at);
const duration = (minutes) => (minutes < 60 ? `${Math.round(minutes)} min` : `${(minutes / 60).toFixed(1)} h`);
const percent = (share) => `${Math.round(share * 100)}%`;

const nameOf = ({ customerName, sample }) => (sample ? `${customerName} (example)` : customerName);

function describe(request) {
  if (request.kind === "reattempt") return `re-attempt on ${dayOnly.format(new Date(request.date))}, ${request.slot}`;
  if (request.kind === "address") {
    const { line1, landmark, city, pincode } = request.address;
    return `new address ${line1}, landmark ${landmark}, ${city} ${pincode}`;
  }
  return request.kind === "prepaid" ? "switch to online payment" : "return to seller";
}

function tag(c) {
  if (c.needsDesk) {
    const why = DESK_REASONS[c.opsReason]?.[0] ?? "Needs desk";
    if (!c.takenBy) return ["warn", why];
    const holder = c.takenBy === me ? "With you" : `With ${c.takenBy}`;
    return c.last.from === "customer" ? ["warn", `${holder}, customer waiting`] : ["", holder];
  }
  if (c.stage === "opted_out") return ["", "Opted out"];
  if (c.stage === "open") return ["", "With agent"];
  if (c.outcome?.kind === "reattempt") return ["good", "Re-attempt booked"];
  return ["", c.outcome ? "Being returned" : "Closed, no change"];
}

function showTiles(m, messageCost) {
  const byAgent = m.booked - m.bookedByDesk;
  const tiles = [
    ["Needs desk", m.needsDesk, `of ${m.conversations} conversations`],
    ["Re-attempts booked", m.booked, `${byAgent} by agent, ${m.bookedByDesk} by desk`],
    ["Delivered", "Not known", "Needs delivery status from the TMS"],
    ["Returns", m.returned, `${m.optedOut} opted out`],
    ["Median time to outcome", m.medianMinutes === null ? "None yet" : duration(m.medianMinutes),
      m.contactedInTime === null ? "Target: under 2 h" : `${percent(m.contactedInTime)} started within 30 min`],
    ["Cost per booked re-attempt", m.costPerBooking === null ? "Not known" : `₹${m.costPerBooking.toFixed(2)}`,
      messageCost === null ? "Message price not set" : `${m.messagesSent} messages at ₹${messageCost.toFixed(2)}. Excludes staff and hosting`],
  ];
  $("tiles").replaceChildren(...tiles.map(([label, value, note]) => {
    const tile = el("div");
    tile.append(el("dt", "", label), el("dd", "value", String(value)), el("dd", "note", note));
    return tile;
  }));
}

const chatUrl = (token) => `${location.origin}/chat#${token}`;

async function copyLink(id, token, button) {
  try {
    // The server first checks that the customer may still be messaged.
    await api(`/${encodeURIComponent(id)}/copied`, {}, "links");
  } catch (error) {
    return showError(error);
  }
  try {
    await navigator.clipboard.writeText(chatUrl(token));
  } catch {
    // Browsers only allow copying on HTTPS or localhost, or with permission.
    window.prompt("Copy this chat link:", chatUrl(token));
  }
  button.textContent = "Copied";
}

function showLink(link) {
  const item = el("li", "link");
  const top = el("div", "top");
  top.append(el("strong", "", nameOf(link)), el("span", "", `Failed ${time(Date.parse(link.attemptedAt))}`));
  const url = el("input");
  url.readOnly = true;
  url.value = chatUrl(link.token);
  url.setAttribute("aria-label", `Chat link for ${nameOf(link)}`);
  url.onfocus = () => url.select();
  const button = el("button", "", "Copy chat link");
  button.type = "button";
  button.dataset.id = link.id;
  button.onclick = () => void copyLink(link.id, link.token, button);
  item.append(
    top, el("div", "preview", `${link.phone} · ${FAILURES[link.reason] ?? link.reason} · AWB ${link.awb}`), url, button,
    el("span", "tag", link.copied ? `Copied by ${link.copied.by}, ${time(link.copied.at)}. Not opened yet.` : "Link not sent yet"),
  );
  return item;
}

let shownList = "";
function showList({ items = [], links = [], total, unopened }) {
  document.querySelector('[data-filter="unopened"]').textContent = `Not started (${unopened})`;
  $("more").textContent = !total ? "No conversations here." : total > items.length + links.length ? `Showing ${items.length + links.length} of ${total}. Search to narrow it down.` : "";
  // Rebuilt only on a change, so keyboard focus and scrolling survive a refresh.
  const key = JSON.stringify([items, links, selected, me]);
  if (key === shownList) return;
  shownList = key;
  const focused = document.activeElement?.dataset?.id;
  $("items").replaceChildren(...links.map(showLink), ...items.map((c) => {
    const button = el("button");
    button.type = "button";
    button.dataset.id = c.id;
    button.setAttribute("aria-current", String(c.id === selected));
    const top = el("div", "top");
    top.append(el("strong", "", nameOf(c)), el("span", "", time(c.last.at)));
    const [tone, label] = tag(c);
    button.append(top, el("div", "preview", `${c.last.from === "customer" ? "" : "Us: "}${c.last.text}`), el("span", `tag ${tone}`, label));
    button.onclick = () => select(c.id);
    const item = el("li");
    item.append(button);
    return item;
  }));
  if (focused) document.querySelector(`#items [data-id="${CSS.escape(focused)}"]`)?.focus();
}

function stateText(c) {
  const parts = [];
  if (c.needsDesk) {
    parts.push(DESK_REASONS[c.opsReason]?.[1] ?? "The agent handed this over.");
    if (c.stage === "opted_out") parts.push("Nobody can message this customer.");
    if (c.takenBy) parts.push(c.takenBy === me ? "You are handling it, and the agent is quiet." : `${c.takenBy} is handling it.`);
  } else if (c.stage === "opted_out") parts.push("The customer opted out, so nobody can message them.");
  else if (c.stage === "open") parts.push("The agent is waiting for the customer.");
  else if (c.outcome) parts.push(`${c.outcome.kind === "reattempt" ? "Re-attempt booked" : "Being returned"} by the ${c.outcome.by}.`);
  else parts.push("Closed with no change.");
  if (c.saving.length) parts.push("Saving to the TMS now.");
  if (c.writes.length) parts.push(`Saved by the agent: ${c.writes.map(({ request }) => describe(request)).join("; ")}.`);
  if (c.pending) parts.push(`${c.opsReason?.endsWith("_not_saved") ? "Not confirmed as saved" : "Not confirmed by the customer"}: ${describe(c.pending)}.`);
  return parts.join(" ");
}

function actionButton(label, path, body, { primary = false, ask } = {}) {
  const button = el("button", primary ? "primary" : "", label);
  button.type = "button";
  const { id } = current;
  button.onclick = () => {
    if (!ask || confirm(ask)) void act(id, path, body);
  };
  return button;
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

let shownDetail = "";
function showDetail(c) {
  current = c;
  $("empty").hidden = true;
  $("open").hidden = false;
  const key = JSON.stringify([c, me]);
  if (key === shownDetail) return;
  shownDetail = key;

  const log = $("log");
  if (log.dataset.id !== c.id) following = true;
  log.dataset.id = c.id;
  $("name").textContent = nameOf(c);
  $("facts").textContent = [
    c.phone, `AWB ${c.awb}`, c.brand, `₹${c.codAmount} COD`, FAILURES[c.reason] ?? c.reason, `attempt ${c.attemptNo}`,
    LANGUAGES[c.language] ?? c.language, `${c.oldLine1}, ${c.city} ${c.oldPincode}`,
  ].join(" · ");
  $("state").textContent = stateText(c);
  $("state").className = `state ${c.needsDesk ? "warn" : ""}`;
  log.replaceChildren(...c.log.map((entry) => {
    const item = el("li", entry.from, entry.text);
    const who = entry.from === "customer" ? c.customerName : entry.from === "agent" ? "Agent" : entry.by;
    item.append(el("small", "", `${who}, ${time(entry.at)}`));
    return item;
  }));
  toEnd();

  const mine = c.stage === "ops" && c.takenBy === me;
  $("composer").hidden = !mine;
  const actions = [];
  if (guest) {
    actions.push(el("span", "quiet", "Guests can read chats and open chat links. Only the desk can reply or finish them."));
  } else if (mine) {
    const unsaved = c.opsReason?.endsWith("_not_saved");
    if (!unsaved && !c.outcome) actions.push(actionButton("Hand back to agent", "hand-back", {}));
    actions.push(
      el("span", "quiet", "Finish, after updating the TMS:"),
      actionButton("Re-attempt booked", "finish", { result: "reattempt" }, { ask: "Is the re-attempt already booked in the TMS? This only records it here." }),
      actionButton("Being returned", "finish", { result: "rto" }, { ask: "Is the return already marked in the TMS? This only records it here." }),
      actionButton("No change", "finish", { result: "none" }),
    );
  } else if (c.stage === "opted_out") {
    if (c.needsDesk) actions.push(actionButton("Checked in the TMS", "checked", {}, { primary: true, ask: "Is everything mentioned above now right in the TMS?" }));
  } else {
    actions.push(actionButton(c.takenBy ? `Take over from ${c.takenBy}` : "Take over", "take-over", {}, { primary: !c.takenBy }));
  }
  if (c.token && c.stage !== "opted_out") {
    const button = el("button", "", "Copy chat link");
    button.type = "button";
    button.onclick = () => void copyLink(c.id, c.token, button);
    actions.push(button);
  }
  $("actions").replaceChildren(...actions);
}

function select(id) {
  if (selected) drafts.set(selected, $("text").value);
  selected = id;
  current = null;
  showError(null);
  $("text").value = drafts.get(id) ?? "";
  $("open").hidden = true;
  $("empty").hidden = true;
  document.body.classList.add("reading");
  void refresh();
}

async function act(id, path, body) {
  if (busy) return false;
  busy = true;
  try {
    const updated = await api(`/${encodeURIComponent(id)}/${path}`, body);
    showError(null);
    if (id === selected) showDetail(updated);
    return true;
  } catch (error) {
    showError(error);
    return false;
  } finally {
    busy = false;
    void refresh();
  }
}

let latest = 0;
let refreshFailed = false;
async function refresh() {
  const turn = ++latest;
  const id = selected;
  try {
    const [overview, open] = await Promise.all([
      api(`?${new URLSearchParams({ filter, search: $("search").value })}`),
      id ? api(`/${encodeURIComponent(id)}`) : null,
    ]);
    // A newer refresh or an action in progress will bring fresher data.
    if (turn !== latest || busy) return;
    me = overview.me;
    guest = overview.guest;
    // Before the first chat there is nothing to see but the customers who haven't started.
    if (!filterChosen && overview.metrics.conversations === 0 && overview.unopened > 0) {
      filterChosen = true;
      filter = "unopened";
      showFilter();
      return void refresh();
    }
    $("sign-out").hidden = me === "Demo desk";
    $("me").textContent = `Signed in as ${me}`;
    $("notice").hidden = !overview.notice;
    $("notice").textContent = overview.notice ?? "";
    showTiles(overview.metrics, overview.messageCost);
    showList(overview);
    if (open) showDetail(open);
    // An error from a button stays until the next action.
    if (refreshFailed) showError(null);
    refreshFailed = false;
  } catch (error) {
    if (turn !== latest) return;
    refreshFailed = true;
    showError(error);
  }
}

function showFilter() {
  for (const button of $("filters").children) button.setAttribute("aria-pressed", String(button.dataset.filter === filter));
}

$("filters").onclick = ({ target }) => {
  if (!target.dataset.filter) return;
  filter = target.dataset.filter;
  filterChosen = true;
  showFilter();
  void refresh();
};
$("search").oninput = () => void refresh();
$("back").onclick = () => document.body.classList.remove("reading");
$("composer").onsubmit = async (event) => {
  event.preventDefault();
  const { id } = current;
  const text = $("text").value;
  if (!text.trim()) return;
  if (!(await act(id, "reply", { text }))) return;
  drafts.delete(id);
  if (selected === id && $("text").value === text) $("text").value = "";
};
$("text").onkeydown = (event) => {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) $("composer").requestSubmit();
};

$("sign-out").onclick = async () => {
  try {
    await api("/end", {}, "session");
    location.href = "/";
  } catch (error) {
    showError(error);
  }
};

showFilter();
void refresh();
setInterval(() => document.hidden || busy || void refresh(), REFRESH_MS);
document.addEventListener("visibilitychange", () => document.hidden || void refresh());
