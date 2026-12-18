
"use strict";

const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const bcrypt = require("bcryptjs");
const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");

const app = express();

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR || "./data";
const USERS_FILE = path.join(DATA_DIR, "users.json");
const PRODUCTION = process.env.NODE_ENV === "production";

const SECRET = process.env.SESSION_SECRET;

if (!SECRET || SECRET.length < 32) {
  throw new Error("Set a SESSION_SECRET of at least 32 characters.");
}

const PUBLIC_ORIGIN = new URL(
  process.env.PUBLIC_ORIGIN || `http://localhost:${PORT}`
).origin;

app.disable("x-powered-by");

if (PRODUCTION) app.set("trust proxy", 1);

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com"],
      imgSrc: ["'self'", "data:", "https://images.unsplash.com"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      baseUri: ["'self'"]
    }
  }
}));

app.use(express.json({ limit: "32kb" }));

app.use(session({
  name: "suas.sid",
  secret: SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: PRODUCTION,
    sameSite: "lax",
    maxAge: 86400000
  }
}));

app.use((req, res, next) => {
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    const origin = req.get("origin");

    if (!origin || origin !== PUBLIC_ORIGIN) {
      return res.status(403).json({
        error: "Request origin rejected."
      });
    }
  }

  next();
});

app.use(express.static(path.join(__dirname, "public")));

const loginLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false
});

const chatLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 15,
  standardHeaders: "draft-8",
  legacyHeaders: false
});

let users = [];
let saveQueue = Promise.resolve();

async function saveUsers() {
  const snapshot = JSON.stringify(users, null, 2);

  saveQueue = saveQueue.then(async () => {
    const temp = USERS_FILE + ".tmp";
    await fs.writeFile(temp, snapshot, { mode: 0o600 });
    await fs.rename(temp, USERS_FILE);
  });

  return saveQueue;
}

async function initialize() {
  await fs.mkdir(DATA_DIR, { recursive: true });

  try {
    users = JSON.parse(await fs.readFile(USERS_FILE, "utf8"));

    if (!Array.isArray(users)) {
      throw new Error("Invalid JSON account database.");
    }
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    users = [];
    await saveUsers();
  }
}

function authenticated(req, res, next) {
  if (!req.session.userId) {
    return res.status(401).json({
      error: "Please sign in."
    });
  }

  next();
}

function safeUser(user) {
  return {
    id: user.id,
    username: user.username
  };
}

app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    name: "SUas-ai"
  });
});

app.get("/api/me", (req, res) => {
  const user = users.find(
    u => u.id === req.session.userId
  );

  if (!user) {
    return res.json({ authenticated: false });
  }

  res.json({
    authenticated: true,
    user: safeUser(user)
  });
});

app.post("/api/register", loginLimit, async (req, res, next) => {
  try {
    const username = String(req.body.username || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
      return res.status(400).json({
        error: "Username must contain 3-24 letters, numbers or underscores."
      });
    }

    if (
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      return res.status(400).json({
        error: "Enter a valid email address."
      });
    }

    if (password.length < 12 || password.length > 128) {
      return res.status(400).json({
        error: "Password must contain 12-128 characters."
      });
    }

    if (users.some(u =>
      u.username.toLowerCase() === username.toLowerCase() ||
      u.email === email
    )) {
      return res.status(409).json({
        error: "That username or email is already registered."
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const user = {
      id: crypto.randomUUID(),
      username,
      email,
      passwordHash,
      createdAt: new Date().toISOString()
    };

    users.push(user);

    try {
      await saveUsers();
    } catch (error) {
      users = users.filter(u => u.id !== user.id);
      throw error;
    }

    req.session.regenerate(error => {
      if (error) return next(error);

      req.session.userId = user.id;

      req.session.save(error => {
        if (error) return next(error);

        res.status(201).json({
          success: true,
          user: safeUser(user)
        });
      });
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/login", loginLimit, async (req, res, next) => {
  try {
    const login = String(req.body.login || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    const user = users.find(u =>
      u.email === login ||
      u.username.toLowerCase() === login
    );

    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).json({
        error: "Incorrect username, email or password."
      });
    }

    req.session.regenerate(error => {
      if (error) return next(error);

      req.session.userId = user.id;

      req.session.save(error => {
        if (error) return next(error);

        res.json({
          success: true,
          user: safeUser(user)
        });
      });
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/logout", authenticated, (req, res) => {
  req.session.destroy(error => {
    if (error) {
      return res.status(500).json({
        error: "Could not log out."
      });
    }

    res.clearCookie("suas.sid", {
      httpOnly: true,
      secure: PRODUCTION,
      sameSite: "lax"
    });

    res.json({ success: true });
  });
});

app.post("/api/chat", authenticated, chatLimit, async (req, res) => {
  const messages = req.body.messages;

  if (
    !Array.isArray(messages) ||
    messages.length < 1 ||
    messages.length > 30
  ) {
    return res.status(400).json({
      error: "Invalid conversation."
    });
  }

  const cleanMessages = [];

  for (const message of messages) {
    if (
      !message ||
      !["user", "assistant"].includes(message.role) ||
      typeof message.content !== "string" ||
      message.content.length > 12000
    ) {
      return res.status(400).json({
        error: "Invalid message."
      });
    }

    cleanMessages.push({
      role: message.role,
      content: message.content
    });
  }

  if (cleanMessages.at(-1).role !== "user") {
    return res.status(400).json({
      error: "A user message is required."
    });
  }

  const apiKey = process.env.QWEN_API_KEY;

  if (!apiKey) {
    return res.status(503).json({
      error: "Qwen API key is not configured."
    });
  }

  const baseURL = (
    process.env.QWEN_BASE_URL ||
    "https://dashscope-intl.aliyuncs.com/compatible-mode/v1"
  ).replace(/\/+$/, "");

  const model = process.env.QWEN_MODEL || "qwen-plus";

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 120000);

  res.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const upstream = await fetch(
      `${baseURL}/chat/completions`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model,
          stream: true,
          temperature: 0.7,
          messages: [
            {
              role: "system",
              content: "You are SUas-ai, an intelligent, helpful and honest assistant. Be clear, creative and responsible."
            },
            ...cleanMessages
          ]
        }),
        signal: controller.signal
      }
    );

    if (!upstream.ok) {
      console.error("Qwen provider status:", upstream.status);

      if (!res.headersSent) {
        return res.status(502).json({
          error: "Qwen could not process this request."
        });
      }

      return res.end();
    }

    if (!upstream.body) {
      return res.status(502).json({
        error: "Qwen returned no response stream."
      });
    }

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    const reader = upstream.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finished = false;

    while (!finished) {
      const { done, value } = await reader.read();

      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        if (!line.startsWith("data:")) continue;

        const data = line.slice(5).trim();

        if (!data) continue;

        if (data === "[DONE]") {
          finished = true;
          break;
        }

        let parsed;

        try {
          parsed = JSON.parse(data);
        } catch {
          continue;
        }

        const content = parsed.choices?.[0]?.delta?.content;

        if (typeof content === "string" && content.length) {
          res.write(
            "data: " +
            JSON.stringify({ content }) +
            "\n\n"
          );
        }
      }
    }

    res.write("data: [DONE]\n\n");
    res.end();

    reader.releaseLock();
  } catch (error) {
    if (!res.headersSent) {
      res.status(502).json({
        error: "Could not connect to Qwen."
      });
    } else if (!res.writableEnded) {
      res.end();
    }

    if (error.name !== "AbortError") {
      console.error("Chat error:", error.message);
    }
  } finally {
    clearTimeout(timeout);
  }
});

app.use((error, req, res, next) => {
  console.error("Server error:", error.message);

  if (res.headersSent) {
    return next(error);
  }

  res.status(500).json({
    error: "An internal server error occurred."
  });
});

initialize().then(() => {
  app.listen(PORT, "0.0.0.0", () => {
    console.log("================================");
    console.log("       SUas-ai is running");
    console.log(`       Port: ${PORT}`);
    console.log("       Engine: Qwen");
    console.log("================================");
  });
}).catch(error => {
  console.error("Startup failed:", error);
  process.exit(1);
});
