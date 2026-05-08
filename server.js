const http = require("http");
const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const { URL } = require("url");
const crypto = require("crypto");

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;
const ROOT_DIR = __dirname;
const DB_PATH = path.join(ROOT_DIR, "backend-data.json");
const JWT_SECRET = process.env.JWT_SECRET || "tuniboost_dev_secret_change_me";
const ACCESS_TOKEN_TTL_SECONDS = 60 * 60 * 12; // 12h
const OTP_TTL_MINUTES = Number(process.env.OTP_TTL_MINUTES || 10);
const SENDGRID_API_KEY = process.env.SENDGRID_API_KEY || "";
const OTP_SENDER_EMAIL = process.env.OTP_SENDER_EMAIL || "no-reply@tuniboost.local";
const TWILIO_ACCOUNT_SID = process.env.TWILIO_ACCOUNT_SID || "";
const TWILIO_AUTH_TOKEN = process.env.TWILIO_AUTH_TOKEN || "";
const TWILIO_FROM_NUMBER = process.env.TWILIO_FROM_NUMBER || "";

const STATIC_FILES = {
    "/": "index.html",
    "/index.html": "index.html",
    "/style.css": "style.css",
    "/script.js": "script.js",
    "/assets/tuniboost-pfp.svg": "assets/tuniboost-pfp.svg",
};

const defaultState = () => ({
    users: {},
    jobs: [],
    posts: [],
    inbox: {},
    otpCodes: {},
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
});

let db = defaultState();
let writeQueue = Promise.resolve();

const loginLimiter = new Map();

function getLimiterKey(req) {
    return String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "unknown");
}

function checkRateLimit(req, action, max = 15, windowMs = 15 * 60 * 1000) {
    const key = `${action}:${getLimiterKey(req)}`;
    const now = Date.now();
    const entry = loginLimiter.get(key) || { count: 0, resetAt: now + windowMs };

    if (now > entry.resetAt) {
        entry.count = 0;
        entry.resetAt = now + windowMs;
    }

    entry.count += 1;
    loginLimiter.set(key, entry);

    return entry.count <= max;
}

function sendJson(res, status, payload) {
    res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,OPTIONS",
    });
    res.end(JSON.stringify(payload));
}

function sendText(res, status, text, contentType = "text/plain; charset=utf-8") {
    res.writeHead(status, {
        "Content-Type": contentType,
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
        "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,OPTIONS",
    });
    res.end(text);
}

function parseJsonBody(req) {
    return new Promise((resolve, reject) => {
        let raw = "";

        req.on("data", (chunk) => {
            raw += chunk;
            if (raw.length > 2 * 1024 * 1024) {
                reject(new Error("Payload too large"));
                req.destroy();
            }
        });

        req.on("end", () => {
            if (!raw) {
                resolve({});
                return;
            }

            try {
                resolve(JSON.parse(raw));
            } catch {
                reject(new Error("Invalid JSON payload"));
            }
        });

        req.on("error", reject);
    });
}

function normalizePhone(value) {
    return String(value || "").replace(/\s+/g, "").replace(/-/g, "");
}

function normalizeTunisiaPhone(value) {
    const cleaned = normalizePhone(value);
    if (/^\+216[2-9]\d{7}$/.test(cleaned)) return cleaned;
    if (/^216[2-9]\d{7}$/.test(cleaned)) return `+${cleaned}`;
    return "";
}

function isValidEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i.test(String(value || ""));
}

function safeArray(value) {
    return Array.isArray(value) ? value : [];
}

function base64UrlEncode(input) {
    return Buffer.from(input).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function base64UrlDecode(input) {
    const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
    return Buffer.from(padded, "base64").toString("utf8");
}

function signJwt(payload) {
    const header = { alg: "HS256", typ: "JWT" };
    const now = Math.floor(Date.now() / 1000);
    const body = {
        ...payload,
        iat: now,
        exp: now + ACCESS_TOKEN_TTL_SECONDS,
    };

    const encodedHeader = base64UrlEncode(JSON.stringify(header));
    const encodedBody = base64UrlEncode(JSON.stringify(body));
    const data = `${encodedHeader}.${encodedBody}`;

    const signature = crypto
        .createHmac("sha256", JWT_SECRET)
        .update(data)
        .digest("base64")
        .replace(/=/g, "")
        .replace(/\+/g, "-")
        .replace(/\//g, "_");

    return `${data}.${signature}`;
}

function verifyJwt(token) {
    if (!token || token.split(".").length !== 3) return null;
    const [h, p, s] = token.split(".");
    const data = `${h}.${p}`;

    const expected = crypto
        .createHmac("sha256", JWT_SECRET)
        .update(data)
        .digest("base64")
        .replace(/=/g, "")
        .replace(/\+/g, "-")
        .replace(/\//g, "_");

    if (expected !== s) return null;

    try {
        const payload = JSON.parse(base64UrlDecode(p));
        const now = Math.floor(Date.now() / 1000);
        if (!payload.exp || payload.exp < now) return null;
        return payload;
    } catch {
        return null;
    }
}

function hashPassword(password) {
    const iterations = 120000;
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = crypto.pbkdf2Sync(password, salt, iterations, 64, "sha512").toString("hex");
    return `pbkdf2$${iterations}$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
    if (!stored) return false;

    if (stored.startsWith("pbkdf2$")) {
        const [, iterationsRaw, salt, originalHash] = stored.split("$");
        const iterations = Number(iterationsRaw || "0");
        if (!iterations || !salt || !originalHash) return false;
        const hash = crypto.pbkdf2Sync(password, salt, iterations, 64, "sha512").toString("hex");
        return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(originalHash));
    }

    return stored === password;
}

function sanitizeUserPublic(user) {
    if (!user) return null;
    const clone = { ...user };
    delete clone.password;
    return clone;
}

function sanitizeUsersObject(usersObj) {
    const users = usersObj && typeof usersObj === "object" ? usersObj : {};
    const next = {};

    Object.keys(users).forEach((emailKey) => {
        const entry = users[emailKey] || {};
        const email = String(entry.email || emailKey || "").toLowerCase();
        const rawPassword = String(entry.password || "");

        next[email] = {
            email,
            password: rawPassword.startsWith("pbkdf2$") ? rawPassword : (rawPassword ? hashPassword(rawPassword) : ""),
            firstname: String(entry.firstname || ""),
            lastname: String(entry.lastname || ""),
            age: Number(entry.age || 0),
            phone: normalizeTunisiaPhone(entry.phone || ""),
            avatarDataUrl: String(entry.avatarDataUrl || ""),
            role: String(entry.role || ""),
            stagePreference: String(entry.stagePreference || ""),
        };
    });

    return next;
}

function sanitizeState(payload) {
    return {
        users: sanitizeUsersObject(payload && payload.users),
        jobs: safeArray(payload && payload.jobs),
        posts: safeArray(payload && payload.posts),
        inbox: payload && typeof payload.inbox === "object" && payload.inbox ? payload.inbox : {},
        otpCodes: payload && typeof payload.otpCodes === "object" && payload.otpCodes ? payload.otpCodes : {},
        createdAt: (payload && payload.createdAt) || db.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
    };
}

function generateOtpCode() {
    return String(Math.floor(100000 + Math.random() * 900000));
}

async function sendOtpByEmail(toEmail, code) {
    if (!SENDGRID_API_KEY) {
        throw new Error("SENDGRID_API_KEY is not configured");
    }

    const response = await fetch("https://api.sendgrid.com/v3/mail/send", {
        method: "POST",
        headers: {
            Authorization: `Bearer ${SENDGRID_API_KEY}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({
            personalizations: [{ to: [{ email: toEmail }] }],
            from: { email: OTP_SENDER_EMAIL },
            subject: "TuniBoost OTP Verification Code",
            content: [
                {
                    type: "text/plain",
                    value: `Your TuniBoost OTP code is: ${code}. It expires in ${OTP_TTL_MINUTES} minutes.`,
                },
            ],
        }),
    });

    if (!response.ok) {
        const text = await response.text();
        throw new Error(`SendGrid error: ${text || response.status}`);
    }
}

async function sendOtpBySms(phone, code) {
    if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_FROM_NUMBER) {
        throw new Error("Twilio credentials are not configured");
    }

    const auth = Buffer.from(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`).toString("base64");
    const body = new URLSearchParams({
        To: phone,
        From: TWILIO_FROM_NUMBER,
        Body: `Your TuniBoost OTP code is ${code}. It expires in ${OTP_TTL_MINUTES} minutes.`,
    });

    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Messages.json`, {
        method: "POST",
        headers: {
            Authorization: `Basic ${auth}`,
            "Content-Type": "application/x-www-form-urlencoded",
        },
        body,
    });

    if (!response.ok) {
        const text = await response.text();
        throw new Error(`Twilio error: ${text || response.status}`);
    }
}

function schedulePersist() {
    db.updatedAt = new Date().toISOString();
    writeQueue = writeQueue
        .then(() => fsp.writeFile(DB_PATH, JSON.stringify(db, null, 2), "utf8"))
        .catch(() => null);
    return writeQueue;
}

async function initDb() {
    try {
        const raw = await fsp.readFile(DB_PATH, "utf8");
        const parsed = JSON.parse(raw);
        db = sanitizeState(parsed);
    } catch {
        db = defaultState();
        await fsp.writeFile(DB_PATH, JSON.stringify(db, null, 2), "utf8");
    }
}

function findRouteMatch(pathname, regex) {
    const match = pathname.match(regex);
    return match ? match.slice(1) : null;
}

function ensureUserExists(email) {
    return db.users[email] || null;
}

function getAuthUser(req) {
    const authHeader = String(req.headers.authorization || "");
    if (!authHeader.startsWith("Bearer ")) return null;
    const token = authHeader.slice("Bearer ".length).trim();
    const payload = verifyJwt(token);
    if (!payload || !payload.email) return null;
    const user = ensureUserExists(String(payload.email).toLowerCase());
    if (!user) return null;
    return sanitizeUserPublic(user);
}

async function handleApi(req, res, urlObj) {
    const { pathname, searchParams } = urlObj;

    if (req.method === "OPTIONS") {
        sendText(res, 204, "");
        return;
    }

    if (req.method === "GET" && pathname === "/api/health") {
        sendJson(res, 200, { status: "ok", now: new Date().toISOString() });
        return;
    }

    if (req.method === "GET" && pathname === "/api/auth/me") {
        const user = getAuthUser(req);
        if (!user) {
            sendJson(res, 401, { error: "Unauthorized" });
            return;
        }

        sendJson(res, 200, { ok: true, user });
        return;
    }

    if (req.method === "POST" && pathname === "/api/auth/send-otp") {
        if (!checkRateLimit(req, "otp-send", 30)) {
            sendJson(res, 429, { error: "Too many OTP requests. Try again later." });
            return;
        }

        const body = await parseJsonBody(req);
        const email = String(body.email || "").trim().toLowerCase();
        const channel = String(body.channel || "").toLowerCase();
        const phone = normalizeTunisiaPhone(body.phone || "");

        if (!isValidEmail(email)) {
            sendJson(res, 400, { error: "Invalid email" });
            return;
        }

        if (channel !== "email" && channel !== "phone") {
            sendJson(res, 400, { error: "Invalid OTP channel" });
            return;
        }

        if (channel === "phone" && !phone) {
            sendJson(res, 400, { error: "Invalid Tunisia phone" });
            return;
        }

        const code = generateOtpCode();
        const target = channel === "phone" ? phone : email;
        const expiresAt = Date.now() + OTP_TTL_MINUTES * 60 * 1000;

        if (channel === "email") {
            await sendOtpByEmail(email, code);
        } else {
            await sendOtpBySms(phone, code);
        }

        db.otpCodes[email] = {
            code,
            channel,
            target,
            expiresAt,
            verified: false,
            sentAt: new Date().toISOString(),
        };

        await schedulePersist();
        sendJson(res, 200, { ok: true, channel, targetMasked: target });
        return;
    }

    if (req.method === "POST" && pathname === "/api/auth/verify-otp") {
        if (!checkRateLimit(req, "otp-verify", 40)) {
            sendJson(res, 429, { error: "Too many OTP verification attempts. Try again later." });
            return;
        }

        const body = await parseJsonBody(req);
        const email = String(body.email || "").trim().toLowerCase();
        const code = String(body.code || "").trim();
        const record = db.otpCodes[email];

        if (!record) {
            sendJson(res, 400, { error: "OTP not requested for this email" });
            return;
        }

        if (Date.now() > Number(record.expiresAt || 0)) {
            delete db.otpCodes[email];
            await schedulePersist();
            sendJson(res, 400, { error: "OTP code expired" });
            return;
        }

        if (record.code !== code) {
            sendJson(res, 400, { error: "Invalid OTP code" });
            return;
        }

        record.verified = true;
        record.verifiedAt = new Date().toISOString();
        await schedulePersist();
        sendJson(res, 200, { ok: true, verified: true });
        return;
    }

    if (req.method === "GET" && pathname === "/api/state") {
        const publicUsers = {};
        Object.keys(db.users || {}).forEach((email) => {
            publicUsers[email] = sanitizeUserPublic(db.users[email]);
        });

        sendJson(res, 200, {
            users: publicUsers,
            jobs: db.jobs,
            posts: db.posts,
            inbox: db.inbox,
            updatedAt: db.updatedAt,
        });
        return;
    }

    if (req.method === "PUT" && pathname === "/api/state") {
        const body = await parseJsonBody(req);
        db = sanitizeState(body);
        await schedulePersist();
        sendJson(res, 200, { ok: true, updatedAt: db.updatedAt });
        return;
    }

    if (req.method === "POST" && pathname === "/api/auth/register") {
        if (!checkRateLimit(req, "register", 20)) {
            sendJson(res, 429, { error: "Too many attempts. Try again later." });
            return;
        }

        const body = await parseJsonBody(req);
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        const phone = normalizeTunisiaPhone(body.phone || "");

        if (!isValidEmail(email) || password.length < 6) {
            sendJson(res, 400, { error: "Invalid email or password" });
            return;
        }

        if (!phone) {
            sendJson(res, 400, { error: "Invalid Tunisia phone" });
            return;
        }

        if (db.users[email]) {
            sendJson(res, 409, { error: "Email already exists" });
            return;
        }

        const otpRecord = db.otpCodes[email];
        if (!otpRecord || otpRecord.verified !== true) {
            sendJson(res, 400, { error: "OTP verification required before registration" });
            return;
        }

        db.users[email] = {
            email,
            password: hashPassword(password),
            firstname: String(body.firstname || ""),
            lastname: String(body.lastname || ""),
            age: Number(body.age || 0),
            phone,
            avatarDataUrl: String(body.avatarDataUrl || ""),
            role: String(body.role || ""),
            stagePreference: String(body.stagePreference || ""),
        };

        delete db.otpCodes[email];

        await schedulePersist();
        sendJson(res, 201, { ok: true, user: sanitizeUserPublic(db.users[email]) });
        return;
    }

    if (req.method === "POST" && pathname === "/api/auth/login") {
        if (!checkRateLimit(req, "login", 30)) {
            sendJson(res, 429, { error: "Too many attempts. Try again later." });
            return;
        }

        const body = await parseJsonBody(req);
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        const user = ensureUserExists(email);

        if (!user || !verifyPassword(password, String(user.password || ""))) {
            sendJson(res, 401, { error: "Invalid credentials" });
            return;
        }

        const token = signJwt({ email });
        sendJson(res, 200, { ok: true, token, user: sanitizeUserPublic(user) });
        return;
    }

    const roleMatch = findRouteMatch(pathname, /^\/api\/users\/(.+)\/role$/);
    if (req.method === "PATCH" && roleMatch) {
        const email = decodeURIComponent(roleMatch[0]).toLowerCase();
        const body = await parseJsonBody(req);
        const user = ensureUserExists(email);

        if (!user) {
            sendJson(res, 404, { error: "User not found" });
            return;
        }

        user.role = String(body.role || user.role || "");
        user.stagePreference = String(body.stagePreference || user.stagePreference || "");
        await schedulePersist();
        sendJson(res, 200, { ok: true, user: sanitizeUserPublic(user) });
        return;
    }

    if (req.method === "GET" && pathname === "/api/jobs") {
        sendJson(res, 200, safeArray(db.jobs));
        return;
    }

    if (req.method === "POST" && pathname === "/api/jobs") {
        const body = await parseJsonBody(req);
        const job = {
            id: String(body.id || `job_${Date.now()}_${Math.floor(Math.random() * 9999)}`),
            title: String(body.title || ""),
            company: String(body.company || ""),
            location: String(body.location || "Tunisie"),
            jobType: String(body.jobType || "CDI"),
            experience: String(body.experience || "Mid"),
            salary: String(body.salary || "Salaire a negocier"),
            description: String(body.description || "").slice(0, 220),
            contactPhone: normalizeTunisiaPhone(body.contactPhone || ""),
            postedByEmail: String(body.postedByEmail || "").toLowerCase(),
            postedByName: String(body.postedByName || "Profil entreprise"),
            postedByAvatar: String(body.postedByAvatar || ""),
            comments: safeArray(body.comments),
            createdAt: new Date().toISOString(),
        };

        if (!job.title || !job.company) {
            sendJson(res, 400, { error: "title and company are required" });
            return;
        }

        db.jobs = [job, ...safeArray(db.jobs)];
        await schedulePersist();
        sendJson(res, 201, job);
        return;
    }

    const jobCommentMatch = findRouteMatch(pathname, /^\/api\/jobs\/([^/]+)\/comments$/);
    if (req.method === "POST" && jobCommentMatch) {
        const jobId = jobCommentMatch[0];
        const body = await parseJsonBody(req);
        let updated = null;

        db.jobs = safeArray(db.jobs).map((item) => {
            if (String(item.id) !== jobId) return item;
            const comments = safeArray(item.comments);
            const nextComment = {
                author: String(body.author || "Utilisateur"),
                text: String(body.text || "").slice(0, 120),
                avatar: String(body.avatar || ""),
                createdAt: new Date().toISOString(),
            };
            updated = { ...item, comments: [...comments, nextComment].slice(-20) };
            return updated;
        });

        if (!updated) {
            sendJson(res, 404, { error: "Job not found" });
            return;
        }

        await schedulePersist();
        sendJson(res, 201, updated);
        return;
    }

    if (req.method === "GET" && pathname === "/api/posts") {
        sendJson(res, 200, safeArray(db.posts));
        return;
    }

    if (req.method === "POST" && pathname === "/api/posts") {
        const body = await parseJsonBody(req);
        const post = {
            id: String(body.id || `post_${Date.now()}_${Math.floor(Math.random() * 9999)}`),
            authorEmail: String(body.authorEmail || "").toLowerCase(),
            authorName: String(body.authorName || "Utilisateur"),
            authorAvatar: String(body.authorAvatar || ""),
            content: String(body.content || "").slice(0, 220),
            reacts: body.reacts && typeof body.reacts === "object" ? body.reacts : { like: 0, support: 0 },
            userReactions: body.userReactions && typeof body.userReactions === "object" ? body.userReactions : {},
            comments: safeArray(body.comments),
            createdAt: body.createdAt || new Date().toISOString(),
        };

        if (!post.content) {
            sendJson(res, 400, { error: "content is required" });
            return;
        }

        db.posts = [post, ...safeArray(db.posts)];
        await schedulePersist();
        sendJson(res, 201, post);
        return;
    }

    const postReactMatch = findRouteMatch(pathname, /^\/api\/posts\/([^/]+)\/react$/);
    if (req.method === "POST" && postReactMatch) {
        const postId = postReactMatch[0];
        const body = await parseJsonBody(req);
        const userEmail = String(body.userEmail || "").toLowerCase();
        const reaction = String(body.reaction || "");
        let updated = null;

        if (!userEmail || (reaction && reaction !== "like" && reaction !== "support")) {
            sendJson(res, 400, { error: "Invalid reaction payload" });
            return;
        }

        db.posts = safeArray(db.posts).map((item) => {
            if (String(item.id) !== postId) return item;
            const map = item.userReactions && typeof item.userReactions === "object" ? { ...item.userReactions } : {};
            if (!reaction) {
                delete map[userEmail];
            } else {
                map[userEmail] = reaction;
            }
            updated = { ...item, userReactions: map };
            return updated;
        });

        if (!updated) {
            sendJson(res, 404, { error: "Post not found" });
            return;
        }

        await schedulePersist();
        sendJson(res, 200, updated);
        return;
    }

    const postCommentMatch = findRouteMatch(pathname, /^\/api\/posts\/([^/]+)\/comments$/);
    if (req.method === "POST" && postCommentMatch) {
        const postId = postCommentMatch[0];
        const body = await parseJsonBody(req);
        let updated = null;

        db.posts = safeArray(db.posts).map((item) => {
            if (String(item.id) !== postId) return item;
            const comments = safeArray(item.comments);
            const nextComment = {
                author: String(body.author || "Utilisateur"),
                text: String(body.text || "").slice(0, 120),
                avatar: String(body.avatar || ""),
                createdAt: new Date().toISOString(),
            };
            updated = { ...item, comments: [...comments, nextComment].slice(-25) };
            return updated;
        });

        if (!updated) {
            sendJson(res, 404, { error: "Post not found" });
            return;
        }

        await schedulePersist();
        sendJson(res, 201, updated);
        return;
    }

    if (req.method === "GET" && pathname === "/api/inbox") {
        const email = String(searchParams.get("email") || "").toLowerCase();
        if (!email) {
            sendJson(res, 400, { error: "email query param is required" });
            return;
        }

        const result = {};
        Object.keys(db.inbox || {}).forEach((threadId) => {
            if (threadId.includes(email)) {
                result[threadId] = db.inbox[threadId];
            }
        });

        sendJson(res, 200, result);
        return;
    }

    if (req.method === "POST" && pathname === "/api/inbox/message") {
        const body = await parseJsonBody(req);
        const fromEmail = String(body.fromEmail || "").toLowerCase();
        const toEmail = String(body.toEmail || "").toLowerCase();
        const text = String(body.text || "").slice(0, 180);

        if (!fromEmail || !toEmail || !text) {
            sendJson(res, 400, { error: "fromEmail, toEmail and text are required" });
            return;
        }

        const threadId = [fromEmail, toEmail].sort().join("__");
        const existing = safeArray(db.inbox[threadId]);
        const message = {
            fromEmail,
            fromName: String(body.fromName || fromEmail),
            text,
            createdAt: new Date().toISOString(),
        };

        db.inbox[threadId] = [...existing, message].slice(-80);
        await schedulePersist();
        sendJson(res, 201, message);
        return;
    }

    sendJson(res, 404, { error: "API route not found" });
}

async function serveStatic(req, res, pathname) {
    const fileName = STATIC_FILES[pathname];
    if (!fileName) {
        sendText(res, 404, "Not found");
        return;
    }

    const filePath = path.join(ROOT_DIR, fileName);

    try {
        const fileBuffer = await fsp.readFile(filePath);
        const ext = path.extname(filePath);
        const contentType = ext === ".html"
            ? "text/html; charset=utf-8"
            : ext === ".css"
                ? "text/css; charset=utf-8"
                : ext === ".svg"
                    ? "image/svg+xml"
                    : "application/javascript; charset=utf-8";
        sendText(res, 200, fileBuffer, contentType);
    } catch {
        sendText(res, 500, "Failed to read static file");
    }
}

const server = http.createServer(async (req, res) => {
    try {
        const urlObj = new URL(req.url, `http://${req.headers.host}`);
        const { pathname } = urlObj;

        if (pathname.startsWith("/api/")) {
            await handleApi(req, res, urlObj);
            return;
        }

        await serveStatic(req, res, pathname);
    } catch (error) {
        sendJson(res, 500, { error: error.message || "Internal Server Error" });
    }
});

(async () => {
    await initDb();
    server.listen(PORT, () => {
        process.stdout.write(`TuniBoost backend running on http://localhost:${PORT}\n`);
    });
})();
