const $ = (id) => document.getElementById(id);

async function session(path = "", body) {
  const response = await fetch(`/api/session${path}`, body && {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function showError(message) {
  $("error").hidden = !message;
  $("error").textContent = message;
}

function show({ user, needsPassword, guestPassword }) {
  $("sign-in").hidden = Boolean(user);
  $("guest").hidden = Boolean(user) || !guestPassword;
  $("signed-in").hidden = !user;
  $("card-title").textContent = !user ? "Sign in" : needsPassword ? "Welcome back" : "Try the demo";
  $("guest-password").textContent = guestPassword ?? "";
  $("who").textContent = !user ? "" : needsPassword ? `Signed in as ${user.name}` : "This demo runs on this computer only, so there is no password.";
  $("sign-out").hidden = !needsPassword;
}

async function signIn(password) {
  const buttons = document.querySelectorAll(".card button");
  for (const button of buttons) button.disabled = true;
  showError("");
  try {
    await session("", { name: $("name").value, password });
    location.href = "/desk";
  } catch (error) {
    showError(error instanceof TypeError ? "Can't reach the server. Please try again." : error.message);
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

$("sign-in").onsubmit = (event) => {
  event.preventDefault();
  void signIn($("password").value);
};
$("as-guest").onclick = () => void signIn($("guest-password").textContent);
$("sign-out").onclick = async () => show(await session("/end", {}));

// Also when the browser's back button brings the page back.
const load = () => session().then(show, () => {});
window.addEventListener("pageshow", ({ persisted }) => persisted && void load());
void load();
