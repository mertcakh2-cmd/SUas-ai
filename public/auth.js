
const $ = id => document.getElementById(id);

let mode = location.hash === "#register" ? "register" : "login";

function renderMode() {
  const registering = mode === "register";

  $("loginTab").classList.toggle("active", !registering);
  $("registerTab").classList.toggle("active", registering);

  $("usernameField").hidden = !registering;
  $("emailField").hidden = !registering;
  $("loginField").hidden = registering;

  $("password").autocomplete = registering
    ? "new-password" : "current-password";

  $("authHeading").innerHTML = registering
    ? "<h2>Create your account.</h2><p>Start exploring SUas-ai today.</p>"
    : "<h2>Welcome back.</h2><p>Sign in to continue to SUas-ai.</p>";

  $("submitButton").innerHTML = registering
    ? "Create account <span>→</span>"
    : "Sign in <span>→</span>";

  $("authMessage").textContent = "";
}

$("loginTab").onclick = () => {
  mode = "login";
  history.replaceState(null, "", "/login.html");
  renderMode();
};

$("registerTab").onclick = () => {
  mode = "register";
  history.replaceState(null, "", "/login.html#register");
  renderMode();
};

$("authForm").addEventListener("submit", async event => {
  event.preventDefault();

  const button = $("submitButton");
  const message = $("authMessage");

  button.disabled = true;
  button.textContent = "Please wait...";
  message.textContent = "";

  const payload = mode === "register"
    ? {
        username: $("username").value,
        email: $("email").value,
        password: $("password").value
      }
    : {
        login: $("login").value,
        password: $("password").value
      };

  try {
    const response = await fetch(
      mode === "register" ? "/api/register" : "/api/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload)
      }
    );

    const result = await response.json();

    if (!response.ok) {
      throw new Error(result.error || "Authentication failed.");
    }

    location.href = "/chat.html";
  } catch (error) {
    message.textContent = error.message;
  } finally {
    button.disabled = false;
    renderMode();
  }
});

renderMode();
