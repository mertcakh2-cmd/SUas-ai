
const $ = id => document.getElementById(id);

const messages = [];
let busy = false;

async function initialize() {
  const response = await fetch("/api/me");

  if (!response.ok) {
    location.href = "/login.html";
    return;
  }

  const result = await response.json();

  if (!result.authenticated) {
    location.href = "/login.html";
    return;
  }

  $("username").textContent = result.user.username;
  $("avatar").textContent = result.user.username[0].toUpperCase();
}

function scrollBottom() {
  $("conversation").scrollTop = $("conversation").scrollHeight;
}

function addMessage(role, content = "") {
  const welcome = $("welcome");
  welcome.style.display = "none";

  const article = document.createElement("article");
  article.className = `message ${role}`;

  const avatar = document.createElement("div");
  avatar.className = "message-avatar";
  avatar.textContent = role === "assistant" ? "S" : "Y";

  const body = document.createElement("div");
  body.className = "message-body";

  const label = document.createElement("span");
  label.className = "message-label";
  label.textContent = role === "assistant" ? "SUas-ai" : "You";

  const text = document.createElement("div");
  text.className = "message-text";
  text.textContent = content;

  body.append(label, text);
  article.append(avatar, body);
  $("messages").append(article);

  scrollBottom();

  return text;
}

function showThinking() {
  const node = addMessage("assistant");
  node.innerHTML = `
    <div class="thinking">
      <span></span><span></span><span></span>
      <small>SUas-ai is thinking</small>
    </div>
  `;
  return node;
}

async function sendMessage(value) {
  const content = value.trim();

  if (!content || busy) return;

  if (content.length > 12000) return;

  busy = true;
  $("send").disabled = true;

  $("prompt").value = "";
  $("prompt").style.height = "auto";

  messages.push({
    role: "user",
    content
  });

  addMessage("user", content);

  const thinking = showThinking();

  try {
    const response = await fetch("/api/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      credentials: "same-origin",
      body: JSON.stringify({
        messages: messages.slice(-30)
      })
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.error || "AI request failed.");
    }

    if (!response.body) {
      throw new Error("Streaming is unavailable.");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();

    let buffer = "";
    let answer = "";
    let firstToken = true;
    let finished = false;

    async function consumeLine(line) {
      if (!line.startsWith("data:")) return false;

      const data = line.slice(5).trim();

      if (!data) return false;

      if (data === "[DONE]") return true;

      const item = JSON.parse(data);

      if (item.error) {
        throw new Error(item.error);
      }

      if (typeof item.content === "string") {
        if (firstToken) {
          thinking.textContent = "";
          firstToken = false;
        }

        answer += item.content;
        thinking.textContent = answer;
        scrollBottom();
      }

      return false;
    }

    while (!finished) {
      const { done, value } = await reader.read();

      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (await consumeLine(line)) {
          finished = true;
          break;
        }
      }
    }

    if (answer.trim()) {
      messages.push({
        role: "assistant",
        content: answer
      });
    } else {
      thinking.textContent = "The model returned an empty response.";
    }

  } catch (error) {
    thinking.textContent = "Error: " + error.message;
    thinking.classList.add("error-text");
  } finally {
    busy = false;
    $("send").disabled = false;
    $("prompt").focus();
    scrollBottom();
  }
}

$("send").addEventListener("click", () => {
  sendMessage($("prompt").value);
});

$("prompt").addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    sendMessage($("prompt").value);
  }
});

$("prompt").addEventListener("input", () => {
  const input = $("prompt");
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 180) + "px";
});

$("newChat").onclick = () => {
  if (busy) return;

  messages.length = 0;
  $("messages").replaceChildren();
  $("welcome").style.display = "flex";
};

document.querySelectorAll("[data-prompt]").forEach(button => {
  button.onclick = () => sendMessage(button.dataset.prompt);
});

$("logout").onclick = async () => {
  await fetch("/api/logout", { method: "POST" });
  location.href = "/";
};

$("menuToggle").onclick = () => {
  $("sidebar").classList.toggle("sidebar-open");
};

initialize();
