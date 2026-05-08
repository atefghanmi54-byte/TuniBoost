const API_BASE = `${window.location.origin}/api`;
const API = `${API_BASE}/jobs`;


const USERS_KEY = "tuniboost_users";
const SESSION_KEY = "tuniboost_session";
const TOKEN_KEY = "tuniboost_token";
const JOBS_KEY = "tuniboost_jobs";
const POSTS_KEY = "tuniboost_posts";
const INBOX_KEY = "tuniboost_inbox";
const DEFAULT_SITE_AVATAR = "/assets/tuniboost-pfp.svg";

const authScreen = document.getElementById("auth-screen");
const signupScreen = document.getElementById("signup-screen");
const roleScreen = document.getElementById("role-screen");
const appScreen = document.getElementById("app-screen");

const loginForm = document.getElementById("login-form");
const loginEmailInput = document.getElementById("login-email");
const loginPasswordInput = document.getElementById("login-password");
const loginMessage = document.getElementById("login-message");
const goSignupBtn = document.getElementById("go-signup-btn");

const signupLastname = document.getElementById("signup-lastname");
const signupFirstname = document.getElementById("signup-firstname");
const signupAge = document.getElementById("signup-age");
const signupEmail = document.getElementById("signup-email");
const signupPhone = document.getElementById("signup-phone");
const signupPassword = document.getElementById("signup-password");
const signupAvatar = document.getElementById("signup-avatar");
const verifyChannel = document.getElementById("verify-channel");
const sendCodeBtn = document.getElementById("send-code-btn");
const verifyCodeInput = document.getElementById("verify-code");
const createAccountBtn = document.getElementById("create-account-btn");
const backLoginBtn = document.getElementById("back-login-btn");
const signupMessage = document.getElementById("signup-message");

const roleSeekerBtn = document.getElementById("role-seeker-btn");
const roleRecruiterBtn = document.getElementById("role-recruiter-btn");
const stageChoice = document.getElementById("stage-choice");
const stageYesBtn = document.getElementById("stage-yes-btn");
const stageNoBtn = document.getElementById("stage-no-btn");
const roleMessage = document.getElementById("role-message");
const continueRoleBtn = document.getElementById("continue-role-btn");

const welcomeText = document.getElementById("welcome-text");
const navAvatar = document.getElementById("nav-avatar");
const logoutBtn = document.getElementById("logout-btn");
const tabButtons = Array.from(document.querySelectorAll(".tab-btn"));
const tabContents = Array.from(document.querySelectorAll(".tab-content"));

const jobsCount = document.getElementById("jobs-count");
const statusText = document.getElementById("status-text");
const updatedAt = document.getElementById("updated-at");
const publishSection = document.getElementById("publish-section");
const publishMessage = document.getElementById("publish-message");
const jobForm = document.getElementById("job-form");
const titleInput = document.getElementById("title");
const companyInput = document.getElementById("company");
const locationInput = document.getElementById("location");
const jobTypeInput = document.getElementById("job-type");
const experienceInput = document.getElementById("experience");
const salaryInput = document.getElementById("salary");
const descriptionInput = document.getElementById("description");
const contactPhoneInput = document.getElementById("contact-phone");
const submitBtn = document.getElementById("submit-btn");
const searchInput = document.getElementById("search-input");
const filterLocationInput = document.getElementById("filter-location");
const resultsCount = document.getElementById("results-count");
const jobsContainer = document.getElementById("jobs");
const accountSummary = document.getElementById("account-summary");
const accountAvatar = document.getElementById("account-avatar");
const postForm = document.getElementById("post-form");
const postContentInput = document.getElementById("post-content");
const postsFeed = document.getElementById("posts-feed");
const inboxList = document.getElementById("inbox-list");
const inboxThread = document.getElementById("inbox-thread");
const inboxForm = document.getElementById("inbox-form");
const inboxInput = document.getElementById("inbox-input");
const inboxSendBtn = document.getElementById("inbox-send-btn");

let users = readJson(USERS_KEY, {});
let allJobs = readJson(JOBS_KEY, []);
let allPosts = readJson(POSTS_KEY, []);
let inboxStore = readJson(INBOX_KEY, {});
let session = readJson(SESSION_KEY, null);
let pendingRoleEmail = "";
let selectedRole = "";
let seekerStagePref = "";
let activeThreadUser = "";
let syncTimer = null;
let isHydratingFromServer = false;
let pendingRolePassword = "";
let authToken = localStorage.getItem(TOKEN_KEY) || "";
let otpVerifiedForSignup = false;

function readJson(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch {
        return fallback;
    }
}

function writeJson(key, value) {
    localStorage.setItem(key, JSON.stringify(value));

    if (!isHydratingFromServer) {
        scheduleStateSync();
    }
}

async function apiRequest(path, options = {}) {
    const authHeader = authToken ? { Authorization: `Bearer ${authToken}` } : {};
    const response = await fetch(`${API_BASE}${path}`, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            ...authHeader,
            ...(options.headers || {}),
        },
    });

    if (!response.ok) {
        const text = await response.text();
        throw new Error(text || `HTTP ${response.status}`);
    }

    if (response.status === 204) return null;
    return response.json();
}

async function hydrateStateFromServer() {
    try {
        const state = await apiRequest("/state");
        if (!state) return;

        isHydratingFromServer = true;

        if (state.users && typeof state.users === "object") {
            users = state.users;
            localStorage.setItem(USERS_KEY, JSON.stringify(users));
        }
        if (Array.isArray(state.jobs)) {
            allJobs = state.jobs;
            localStorage.setItem(JOBS_KEY, JSON.stringify(allJobs));
        }
        if (Array.isArray(state.posts)) {
            allPosts = state.posts;
            localStorage.setItem(POSTS_KEY, JSON.stringify(allPosts));
        }
        if (state.inbox && typeof state.inbox === "object") {
            inboxStore = state.inbox;
            localStorage.setItem(INBOX_KEY, JSON.stringify(inboxStore));
        }
    } catch {
        // Keep local state if backend is not reachable.
    } finally {
        isHydratingFromServer = false;
    }
}

function scheduleStateSync() {
    if (syncTimer) {
        clearTimeout(syncTimer);
    }

    syncTimer = setTimeout(() => {
        syncTimer = null;
        void pushStateToServer();
    }, 250);
}

async function pushStateToServer() {
    try {
        await apiRequest("/state", {
            method: "PUT",
            body: JSON.stringify({
                users,
                jobs: allJobs,
                posts: allPosts,
                inbox: inboxStore,
            }),
        });
    } catch {
        // Silent fallback to local mode.
    }
}

function getInitials(firstname = "", lastname = "") {
    const a = String(firstname).trim().charAt(0).toUpperCase();
    const b = String(lastname).trim().charAt(0).toUpperCase();
    return `${a || "T"}${b || "B"}`;
}

function createFallbackAvatar(firstname = "", lastname = "") {
    return DEFAULT_SITE_AVATAR;
}

function getUserAvatar(user) {
    if (!user) return createFallbackAvatar();
    return user.avatarDataUrl || createFallbackAvatar(user.firstname, user.lastname);
}

function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Lecture image impossible"));
        reader.readAsDataURL(file);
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

function isValidTunisiaPhone(value) {
    return Boolean(normalizeTunisiaPhone(value));
}

function isValidEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i.test(String(value || ""));
}

function showScreen(id) {
    [authScreen, signupScreen, roleScreen, appScreen].forEach((s) => {
        s.classList.toggle("active", s.id === id);
    });
}

function updateTime() {
    updatedAt.textContent = new Date().toLocaleTimeString("fr-TN", { hour: "2-digit", minute: "2-digit" });
}

function updateSalaryState() {
    const isStage = jobTypeInput.value === "Stage";
    salaryInput.disabled = isStage;
    if (isStage) {
        salaryInput.value = "";
        salaryInput.placeholder = "Bloque pour Stage";
    } else {
        salaryInput.placeholder = "Ex: 2200 TND";
    }
}

function formatJobType(value) {
    return value || "CDI";
}

function normalizeJob(job) {
    const comments = Array.isArray(job.comments)
        ? job.comments.map((item) => {
            if (typeof item === "string") {
                return { author: "Utilisateur", text: item, avatar: createFallbackAvatar() };
            }
            return {
                author: item.author || "Utilisateur",
                text: item.text || "",
                avatar: item.avatar || createFallbackAvatar(),
            };
        })
        : [];

    return {
        id: job.id || `job_${Date.now()}_${Math.floor(Math.random() * 9999)}`,
        title: job.title || "",
        company: job.company || "",
        location: job.location || "Tunisie",
        jobType: formatJobType(job.jobType),
        experience: job.experience || "Mid",
        salary: job.salary || "Salaire a negocier",
        description: String(job.description || "").slice(0, 70),
        contactPhone: normalizeTunisiaPhone(job.contactPhone || ""),
        postedByEmail: String(job.postedByEmail || "").toLowerCase(),
        postedByName: job.postedByName || "Profil entreprise",
        postedByAvatar: job.postedByAvatar || createFallbackAvatar(),
        comments,
    };
}

function normalizePost(post) {
    const reacts = post.reacts && typeof post.reacts === "object"
        ? {
            like: Number(post.reacts.like || 0),
            support: Number(post.reacts.support || 0),
        }
        : { like: 0, support: 0 };

    const userReactionsRaw = post.userReactions && typeof post.userReactions === "object"
        ? post.userReactions
        : {};

    const userReactions = {};
    Object.keys(userReactionsRaw).forEach((email) => {
        const value = userReactionsRaw[email];
        if (value === "like" || value === "support") {
            userReactions[String(email).toLowerCase()] = value;
        }
    });

    const comments = Array.isArray(post.comments)
        ? post.comments.map((item) => ({
            author: item.author || "Utilisateur",
            text: String(item.text || "").slice(0, 120),
            avatar: item.avatar || createFallbackAvatar(),
        }))
        : [];

    return {
        id: post.id || `post_${Date.now()}_${Math.floor(Math.random() * 9999)}`,
        authorEmail: post.authorEmail || "",
        authorName: post.authorName || "Utilisateur",
        authorAvatar: post.authorAvatar || createFallbackAvatar(),
        content: String(post.content || "").slice(0, 220),
        createdAt: post.createdAt || new Date().toISOString(),
        reacts,
        userReactions,
        comments,
    };
}

function getPostReactionCounts(post) {
    const counts = { like: 0, support: 0 };
    const keys = Object.keys(post.userReactions || {});

    if (keys.length > 0) {
        keys.forEach((email) => {
            const reaction = post.userReactions[email];
            if (reaction === "like" || reaction === "support") {
                counts[reaction] += 1;
            }
        });
        return counts;
    }

    return {
        like: Number(post.reacts.like || 0),
        support: Number(post.reacts.support || 0),
    };
}

function getThreadId(a, b) {
    return [String(a || "").toLowerCase(), String(b || "").toLowerCase()].sort().join("__");
}

function renderInbox() {
    const me = getCurrentUser();
    if (!me) return;

    const contacts = new Set();
    Object.keys(inboxStore).forEach((threadId) => {
        if (!threadId.includes(me.email.toLowerCase())) return;
        const [u1, u2] = threadId.split("__");
        const other = u1 === me.email.toLowerCase() ? u2 : u1;
        if (other) contacts.add(other);
    });

    if (contacts.size === 0) {
        inboxList.innerHTML = "<p class='muted'>Aucune conversation.</p>";
        inboxThread.innerHTML = "<p class='muted'>Selectionnez une conversation.</p>";
        inboxInput.disabled = true;
        inboxSendBtn.disabled = true;
        return;
    }

    const contactList = Array.from(contacts);
    if (!activeThreadUser || !contactList.includes(activeThreadUser)) {
        activeThreadUser = contactList[0];
    }

    inboxList.innerHTML = contactList.map((email) => {
        const profile = users[email];
        const name = profile ? `${profile.firstname} ${profile.lastname}` : email;
        const avatar = profile ? getUserAvatar(profile) : createFallbackAvatar();
        return `
            <div class="inbox-person ${activeThreadUser === email ? "active" : ""}" data-dm-user="${email}">
                <img class="avatar avatar-sm" src="${avatar}" alt="avatar conversation">
                <span>${name}</span>
            </div>
        `;
    }).join("");

    const thread = inboxStore[getThreadId(me.email, activeThreadUser)] || [];
    inboxThread.innerHTML = thread.length
        ? thread.map((msg) => `<div class="msg-item"><strong>${msg.fromName}:</strong> ${msg.text}</div>`).join("")
        : "<p class='muted'>Pas encore de messages dans cette conversation.</p>";

    inboxInput.disabled = false;
    inboxSendBtn.disabled = false;
}

function openDmWithUser(targetEmail) {
    const me = getCurrentUser();
    if (!targetEmail || !me) return;
    if (targetEmail === me.email.toLowerCase()) return;
    activeThreadUser = String(targetEmail).toLowerCase();
    renderInbox();
}

function renderPosts() {
    const me = getCurrentUser();
    const posts = allPosts.map(normalizePost);

    if (posts.length === 0) {
        postsFeed.innerHTML = "<div class='post-card'><p class='muted'>Aucun post pour le moment.</p></div>";
        return;
    }

    postsFeed.innerHTML = posts.map((post) => {
        const dmTarget = (post.authorEmail || "").toLowerCase();
        const counts = getPostReactionCounts(post);
        const myReaction = me ? post.userReactions[String(me.email).toLowerCase()] : "";
        return `
        <article class="post-card" data-post-id="${post.id}">
            <div class="post-header">
                <img class="avatar avatar-sm" src="${post.authorAvatar}" alt="avatar post">
                <div>
                    <h4>${post.authorName}</h4>
                    <p class="muted">${new Date(post.createdAt).toLocaleString("fr-TN")}</p>
                </div>
            </div>
            <p class="post-body">${post.content}</p>
            <div class="react-row">
                <button class="react-btn ${myReaction === "like" ? "selected" : ""}" type="button" data-react="like" data-post-react-id="${post.id}">Like (${counts.like})</button>
                <button class="react-btn ${myReaction === "support" ? "selected" : ""}" type="button" data-react="support" data-post-react-id="${post.id}">Support (${counts.support})</button>
                <button class="react-btn ${dmTarget ? "" : "disabled"}" type="button" data-dm-user="${dmTarget}">Envoyer message</button>
            </div>
            <form class="post-comment-form" data-post-comment-id="${post.id}">
                <input type="text" maxlength="120" placeholder="Commenter ce post..." required>
                <button type="submit">Commenter</button>
            </form>
            <div class="comment-list">
                ${post.comments.length ? post.comments.map((c) => `
                    <div class="comment-item">
                        <img class="avatar avatar-sm" src="${c.avatar}" alt="avatar commentaire">
                        <p><strong>${c.author}:</strong> ${c.text}</p>
                    </div>
                `).join("") : "<p class='muted'>Aucun commentaire.</p>"}
            </div>
        </article>
    `;
    }).join("");
}

function getCurrentUser() {
    if (!session || !session.email) return null;
    return users[session.email] || null;
}

function updateAppVisibilityByRole() {
    const user = getCurrentUser();
    if (!user) return;

    const isSeeker = user.role === "seeker";
    publishSection.classList.toggle("hidden", isSeeker);

    if (isSeeker) {
        publishMessage.textContent = "Profil chercheur: publication masquee, offres uniquement.";
    } else {
        publishMessage.textContent = "Profil recruteur: vous pouvez publier des offres.";
    }
}

function renderSessionProfileVisuals() {
    const user = getCurrentUser();
    const avatarSrc = getUserAvatar(user);
    navAvatar.src = avatarSrc;
    accountAvatar.src = avatarSrc;
}

function renderAccountSummary() {
    const user = getCurrentUser();
    if (!user) {
        accountSummary.innerHTML = "";
        return;
    }

    accountSummary.innerHTML = `
        <div class="account-item"><strong>Nom complet</strong><p>${user.firstname} ${user.lastname}</p></div>
        <div class="account-item"><strong>Age</strong><p>${user.age}</p></div>
        <div class="account-item"><strong>Email</strong><p>${user.email}</p></div>
        <div class="account-item"><strong>Telephone</strong><p>${user.phone}</p></div>
        <div class="account-item"><strong>Profil</strong><p>${user.role === "seeker" ? "Chercheur de travail" : "Recruteur"}</p></div>
        <div class="account-item"><strong>Preference stage</strong><p>${user.stagePreference || "N/A"}</p></div>
        <div class="account-item"><strong>Photo</strong><p>Profil avec photo active.</p></div>
    `;
}

function renderJobs() {
    const keyword = searchInput.value.trim().toLowerCase();
    const city = filterLocationInput.value.trim().toLowerCase();

    const normalized = allJobs.map(normalizeJob);
    const filtered = normalized.filter((job) => {
        const byKeyword =
            !keyword ||
            job.title.toLowerCase().includes(keyword) ||
            job.company.toLowerCase().includes(keyword) ||
            job.description.toLowerCase().includes(keyword);
        const byCity = !city || job.location.toLowerCase().includes(city);
        return byKeyword && byCity;
    });

    jobsCount.textContent = String(normalized.length);
    resultsCount.textContent = `${filtered.length} resultat(s)`;

    if (filtered.length === 0) {
        jobsContainer.innerHTML = '<div class="job">Aucune offre disponible.</div>';
        return;
    }

    jobsContainer.innerHTML = filtered.map((job) => {
        const phone = normalizeTunisiaPhone(job.contactPhone);
        const waLink = phone ? `https://wa.me/${phone.replace("+", "")}` : "#";
        const telLink = phone ? `tel:${phone}` : "#";
        const commentsHtml = job.comments.length
            ? `<div class="comment-list">${job.comments.map((c) => `
                <div class="comment-item">
                    <img class="avatar avatar-sm" src="${c.avatar}" alt="avatar commentaire">
                    <p><strong>${c.author}:</strong> ${c.text}</p>
                </div>
            `).join("")}</div>`
            : '<p class="muted">Aucun commentaire pour le moment.</p>';

        const dmTarget = (job.postedByEmail || "").toLowerCase();
        return `
            <article class="job" data-job-id="${job.id}">
                <div class="job-top">
                    <div class="job-author">
                        <img class="avatar avatar-sm" src="${job.postedByAvatar}" alt="avatar auteur">
                        <div>
                            <p class="muted">${job.postedByName}</p>
                        </div>
                    </div>
                    <div>
                        <h4>${job.title || "Poste"}</h4>
                        <p class="muted">${job.company}</p>
                    </div>
                    <span class="chip">${job.experience}</span>
                </div>
                <div class="job-meta">
                    <span class="chip">${job.location}</span>
                    <span class="chip">${job.jobType}</span>
                    <span class="chip">${job.salary}</span>
                    <span class="chip">${phone || "Telephone manquant"}</span>
                </div>
                <p>${job.description || "Description non renseignee."}</p>
                <div class="job-actions">
                    <a class="action-btn whatsapp ${phone ? "" : "disabled"}" href="${waLink}" target="_blank" rel="noreferrer">WhatsApp</a>
                    <a class="action-btn phone ${phone ? "" : "disabled"}" href="${telLink}">Telephone</a>
                    <button class="react-btn ${dmTarget ? "" : "disabled"}" type="button" data-dm-user="${dmTarget}">Envoyer message</button>
                </div>
                <div class="comment-box">
                    <form class="comment-form" data-comment-job-id="${job.id}">
                        <input type="text" maxlength="120" placeholder="Laisser un commentaire" required>
                        <button type="submit">Commenter</button>
                    </form>
                    ${commentsHtml}
                </div>
            </article>
        `;
    }).join("");
}

function persistJobs(jobs) {
    allJobs = jobs.map(normalizeJob);
    writeJson(JOBS_KEY, allJobs);
    renderJobs();
}

async function loadJobs() {
    statusText.textContent = "Synchronisation...";

    try {
        const response = await fetch(API);
        if (!response.ok) throw new Error("API offline");
        const jobs = await response.json();
        persistJobs(Array.isArray(jobs) ? jobs : []);
        statusText.textContent = "Actif";
        updateTime();
    } catch {
        persistJobs(allJobs);
        statusText.textContent = "Mode local";
        updateTime();
    }
}

async function saveJobToApi(payload) {
    try {
        const res = await fetch(API, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });
        return res.ok;
    } catch {
        return false;
    }
}

function resetRoleButtons() {
    [roleSeekerBtn, roleRecruiterBtn, stageYesBtn, stageNoBtn].forEach((btn) => btn.classList.remove("selected"));
}

loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const email = loginEmailInput.value.trim().toLowerCase();
    const password = loginPasswordInput.value;

    if (!isValidEmail(email) || !password) {
        loginMessage.textContent = "Email ou mot de passe invalide.";
        return;
    }

    try {
        const data = await apiRequest("/auth/login", {
            method: "POST",
            body: JSON.stringify({ email, password }),
        });

        const user = data && data.user;
        const token = data && data.token;
        if (!user || !token) {
            loginMessage.textContent = "Reponse login invalide.";
            return;
        }

        authToken = token;
        localStorage.setItem(TOKEN_KEY, authToken);

        users[email] = user;
        writeJson(USERS_KEY, users);

        session = { email };
        writeJson(SESSION_KEY, session);

        loginMessage.textContent = "Connexion reussie.";
        showScreen("app-screen");
        welcomeText.textContent = `Bienvenue ${user.firstname} ${user.lastname}`;
        renderSessionProfileVisuals();
        updateAppVisibilityByRole();
        renderAccountSummary();
        renderJobs();
        renderPosts();
        renderInbox();
        await loadJobs();
    } catch (error) {
        loginMessage.textContent = error.message || "Compte introuvable ou mot de passe incorrect.";
    }
});

goSignupBtn.addEventListener("click", () => {
    signupMessage.textContent = "Un code sera requis pour finaliser le compte.";
    showScreen("signup-screen");
});

backLoginBtn.addEventListener("click", () => {
    showScreen("auth-screen");
});

sendCodeBtn.addEventListener("click", async () => {
    const email = signupEmail.value.trim().toLowerCase();
    const phone = normalizeTunisiaPhone(signupPhone.value);

    if (!isValidEmail(email)) {
        signupMessage.textContent = "Email invalide.";
        return;
    }

    if (!phone) {
        signupMessage.textContent = "Numero tunisien invalide. Utilisez 216 ou +216.";
        return;
    }

    const channel = verifyChannel.value;
    const target = channel === "email" ? email : phone;

    try {
        await apiRequest("/auth/send-otp", {
            method: "POST",
            body: JSON.stringify({ email, phone, channel }),
        });
        otpVerifiedForSignup = false;
        signupMessage.textContent = `Code envoye via ${channel} vers ${target}.`;
    } catch (error) {
        signupMessage.textContent = error.message || "Impossible d'envoyer le code OTP.";
    }
});

createAccountBtn.addEventListener("click", async () => {
    const lastname = signupLastname.value.trim();
    const firstname = signupFirstname.value.trim();
    const age = Number(signupAge.value);
    const email = signupEmail.value.trim().toLowerCase();
    const phone = normalizeTunisiaPhone(signupPhone.value);
    const password = signupPassword.value;
    const code = verifyCodeInput.value.trim();

    if (!lastname || !firstname || !age || !email || !phone || !password) {
        signupMessage.textContent = "Tous les champs sont obligatoires.";
        return;
    }

    if (age < 16 || age > 75) {
        signupMessage.textContent = "Age doit etre entre 16 et 75.";
        return;
    }

    if (!isValidEmail(email)) {
        signupMessage.textContent = "Email invalide.";
        return;
    }

    if (!isValidTunisiaPhone(phone)) {
        signupMessage.textContent = "Numero tunisien invalide.";
        return;
    }

    if (!code) {
        signupMessage.textContent = "Entrez le code OTP recu.";
        return;
    }

    if (users[email]) {
        signupMessage.textContent = "Cet email est deja utilise.";
        return;
    }

    let avatarDataUrl = "";
    const avatarFile = signupAvatar.files && signupAvatar.files[0];
    if (avatarFile) {
        try {
            avatarDataUrl = await readFileAsDataUrl(avatarFile);
        } catch {
            signupMessage.textContent = "Impossible de lire la photo. Reessayez.";
            return;
        }
    }

    try {
        await apiRequest("/auth/verify-otp", {
            method: "POST",
            body: JSON.stringify({ email, code }),
        });
        otpVerifiedForSignup = true;
    } catch (error) {
        signupMessage.textContent = error.message || "Code OTP incorrect ou expire.";
        return;
    }

    if (!otpVerifiedForSignup) {
        signupMessage.textContent = "Verification OTP requise.";
        return;
    }

    try {
        const data = await apiRequest("/auth/register", {
            method: "POST",
            body: JSON.stringify({
                email,
                password,
                lastname,
                firstname,
                age,
                phone,
                avatarDataUrl,
                role: "",
                stagePreference: "",
            }),
        });

        if (!data || !data.user) {
            signupMessage.textContent = "Reponse inscription invalide.";
            return;
        }

        users[email] = data.user;
        writeJson(USERS_KEY, users);
    } catch (error) {
        signupMessage.textContent = error.message || "Erreur inscription.";
        return;
    }

    pendingRoleEmail = email;
    pendingRolePassword = password;
    otpVerifiedForSignup = false;
    selectedRole = "";
    seekerStagePref = "";
    resetRoleButtons();
    stageChoice.classList.add("hidden");
    continueRoleBtn.disabled = true;
    roleMessage.textContent = "Selectionnez votre profil pour continuer.";
    showScreen("role-screen");
});

roleSeekerBtn.addEventListener("click", () => {
    selectedRole = "seeker";
    resetRoleButtons();
    roleSeekerBtn.classList.add("selected");
    stageChoice.classList.remove("hidden");
    continueRoleBtn.disabled = true;
    seekerStagePref = "";
    roleMessage.textContent = "Choisissez aussi si vous cherchez un stage.";
});

roleRecruiterBtn.addEventListener("click", () => {
    selectedRole = "recruiter";
    seekerStagePref = "N/A";
    resetRoleButtons();
    roleRecruiterBtn.classList.add("selected");
    stageChoice.classList.add("hidden");
    continueRoleBtn.disabled = false;
    roleMessage.textContent = "Profil recruteur selectionne.";
});

stageYesBtn.addEventListener("click", () => {
    if (selectedRole !== "seeker") return;
    stageYesBtn.classList.add("selected");
    stageNoBtn.classList.remove("selected");
    seekerStagePref = "Stage";
    continueRoleBtn.disabled = false;
    roleMessage.textContent = "Profil chercheur (stage) configure.";
});

stageNoBtn.addEventListener("click", () => {
    if (selectedRole !== "seeker") return;
    stageNoBtn.classList.add("selected");
    stageYesBtn.classList.remove("selected");
    seekerStagePref = "Non stage";
    continueRoleBtn.disabled = false;
    roleMessage.textContent = "Profil chercheur (emploi) configure.";
});

continueRoleBtn.addEventListener("click", async () => {
    if (!pendingRoleEmail || !users[pendingRoleEmail]) return;

    try {
        const role = selectedRole;
        const stagePreference = selectedRole === "seeker" ? seekerStagePref : "N/A";

        const updated = await apiRequest(`/users/${encodeURIComponent(pendingRoleEmail)}/role`, {
            method: "PATCH",
            body: JSON.stringify({ role, stagePreference }),
        });

        if (updated && updated.user) {
            users[pendingRoleEmail] = updated.user;
            writeJson(USERS_KEY, users);
        }

        const loginData = await apiRequest("/auth/login", {
            method: "POST",
            body: JSON.stringify({
                email: pendingRoleEmail,
                password: pendingRolePassword,
            }),
        });

        if (!loginData || !loginData.user || !loginData.token) {
            roleMessage.textContent = "Erreur apres configuration profil.";
            return;
        }

        authToken = loginData.token;
        localStorage.setItem(TOKEN_KEY, authToken);

        users[pendingRoleEmail] = loginData.user;
        writeJson(USERS_KEY, users);

        session = { email: pendingRoleEmail };
        writeJson(SESSION_KEY, session);

        pendingRoleEmail = "";
        pendingRolePassword = "";

        showScreen("app-screen");
        const user = getCurrentUser();
        welcomeText.textContent = `Bienvenue ${user.firstname} ${user.lastname}`;
        renderSessionProfileVisuals();
        updateAppVisibilityByRole();
        renderAccountSummary();
        renderJobs();
        renderPosts();
        renderInbox();
        await loadJobs();
    } catch (error) {
        roleMessage.textContent = error.message || "Impossible de finaliser le role.";
    }
});

logoutBtn.addEventListener("click", () => {
    session = null;
    authToken = "";
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(SESSION_KEY);
    loginForm.reset();
    showScreen("auth-screen");
    loginMessage.textContent = "Entrez votre email et mot de passe.";
    activeThreadUser = "";
    const fallback = createFallbackAvatar();
    navAvatar.src = fallback;
    accountAvatar.src = fallback;
});

jobTypeInput.addEventListener("change", updateSalaryState);

jobForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const user = getCurrentUser();
    if (!user || user.role !== "recruiter") {
        publishMessage.textContent = "Seuls les recruteurs peuvent publier des offres.";
        return;
    }

    const title = titleInput.value.trim();
    const company = companyInput.value.trim();
    const location = locationInput.value.trim();
    const jobType = jobTypeInput.value;
    const experience = experienceInput.value;
    const salary = jobType === "Stage" ? "Non remunere (Stage)" : (salaryInput.value.trim() || "Salaire a negocier");
    const description = descriptionInput.value.trim().slice(0, 70);
    const contactPhone = normalizeTunisiaPhone(contactPhoneInput.value.trim() || user.phone);

    if (!title || !company || !location || !description) {
        publishMessage.textContent = "Remplissez tous les champs obligatoires.";
        return;
    }

    if (!contactPhone) {
        publishMessage.textContent = "Numero telephone tunisien obligatoire (216).";
        return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = "Ajout...";

    const payload = normalizeJob({
        title,
        company,
        location,
        jobType,
        experience,
        salary,
        description,
        contactPhone,
        comments: [],
        postedByEmail: user.email,
        postedByName: `${user.firstname} ${user.lastname}`,
        postedByAvatar: getUserAvatar(user),
    });

    const apiSaved = await saveJobToApi(payload);

    allJobs = [payload, ...allJobs.map(normalizeJob)];
    writeJson(JOBS_KEY, allJobs);
    renderJobs();
    updateTime();

    publishMessage.textContent = apiSaved
        ? "Offre ajoutee et synchronisee avec le serveur."
        : "Offre ajoutee en mode local.";

    jobForm.reset();
    contactPhoneInput.value = user.phone;
    updateSalaryState();

    submitBtn.disabled = false;
    submitBtn.textContent = "Ajouter l'offre";
});

postForm.addEventListener("submit", (event) => {
    event.preventDefault();

    const user = getCurrentUser();
    if (!user) return;

    const content = postContentInput.value.trim().slice(0, 220);
    if (!content) return;

    const post = normalizePost({
        authorEmail: user.email,
        authorName: `${user.firstname} ${user.lastname}`,
        authorAvatar: getUserAvatar(user),
        content,
        reacts: { like: 0, support: 0 },
        userReactions: {},
        comments: [],
        createdAt: new Date().toISOString(),
    });

    allPosts = [post, ...allPosts.map(normalizePost)];
    writeJson(POSTS_KEY, allPosts);
    postForm.reset();
    renderPosts();
});

jobsContainer.addEventListener("submit", (event) => {
    const form = event.target.closest("form.comment-form");
    if (!form) return;

    event.preventDefault();

    const user = getCurrentUser();
    if (!user) return;

    const jobId = form.dataset.commentJobId;
    const input = form.querySelector("input");
    const text = input.value.trim();

    if (!text) return;

    allJobs = allJobs.map((job) => {
        const normalized = normalizeJob(job);
        if (normalized.id !== jobId) return normalized;
        return {
            ...normalized,
            comments: [
                ...normalized.comments,
                {
                    author: `${user.firstname}`,
                    text,
                    avatar: getUserAvatar(user),
                },
            ].slice(-8),
        };
    });

    writeJson(JOBS_KEY, allJobs);
    input.value = "";
    renderJobs();
});

jobsContainer.addEventListener("click", (event) => {
    const button = event.target.closest("[data-dm-user]");
    if (!button) return;

    const target = String(button.dataset.dmUser || "").toLowerCase();
    if (!target) return;
    openDmWithUser(target);
});

postsFeed.addEventListener("click", (event) => {
    const reactBtn = event.target.closest("[data-post-react-id]");
    if (reactBtn) {
        const me = getCurrentUser();
        if (!me) return;

        const postId = reactBtn.dataset.postReactId;
        const reactType = reactBtn.dataset.react;
        if (!postId || (reactType !== "like" && reactType !== "support")) return;

        allPosts = allPosts.map((post) => {
            const normalized = normalizePost(post);
            if (normalized.id !== postId) return normalized;

            const userEmail = String(me.email).toLowerCase();
            const nextUserReactions = { ...(normalized.userReactions || {}) };
            const currentReaction = nextUserReactions[userEmail] || "";

            if (currentReaction === reactType) {
                delete nextUserReactions[userEmail];
            } else {
                nextUserReactions[userEmail] = reactType;
            }

            return {
                ...normalized,
                userReactions: nextUserReactions,
            };
        });
        writeJson(POSTS_KEY, allPosts);
        renderPosts();
        return;
    }

    const dmBtn = event.target.closest("[data-dm-user]");
    if (dmBtn) {
        const target = String(dmBtn.dataset.dmUser || "").toLowerCase();
        if (!target) return;
        openDmWithUser(target);
    }
});

postsFeed.addEventListener("submit", (event) => {
    const form = event.target.closest("form.post-comment-form");
    if (!form) return;
    event.preventDefault();

    const user = getCurrentUser();
    if (!user) return;

    const input = form.querySelector("input");
    const text = input.value.trim().slice(0, 120);
    const postId = form.dataset.postCommentId;
    if (!text || !postId) return;

    allPosts = allPosts.map((post) => {
        const normalized = normalizePost(post);
        if (normalized.id !== postId) return normalized;
        return {
            ...normalized,
            comments: [
                ...normalized.comments,
                { author: user.firstname, text, avatar: getUserAvatar(user) },
            ].slice(-8),
        };
    });

    writeJson(POSTS_KEY, allPosts);
    input.value = "";
    renderPosts();
});

inboxList.addEventListener("click", (event) => {
    const person = event.target.closest("[data-dm-user]");
    if (!person) return;
    const target = String(person.dataset.dmUser || "").toLowerCase();
    if (!target) return;
    openDmWithUser(target);
});

inboxForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const me = getCurrentUser();
    if (!me || !activeThreadUser) return;

    const text = inboxInput.value.trim().slice(0, 180);
    if (!text) return;

    const threadId = getThreadId(me.email, activeThreadUser);
    const existing = Array.isArray(inboxStore[threadId]) ? inboxStore[threadId] : [];
    inboxStore[threadId] = [
        ...existing,
        { fromEmail: me.email, fromName: me.firstname, text, createdAt: new Date().toISOString() },
    ].slice(-50);

    writeJson(INBOX_KEY, inboxStore);
    inboxInput.value = "";
    renderInbox();
});

searchInput.addEventListener("input", renderJobs);
filterLocationInput.addEventListener("input", renderJobs);

tabButtons.forEach((button) => {
    button.addEventListener("click", () => {
        tabButtons.forEach((b) => b.classList.remove("active"));
        tabContents.forEach((tab) => tab.classList.remove("active"));
        button.classList.add("active");
        document.getElementById(button.dataset.tab).classList.add("active");
    });
});

async function bootstrap() {
    await hydrateStateFromServer();

    allJobs = allJobs.map(normalizeJob);
    allPosts = allPosts.map(normalizePost);
    inboxStore = inboxStore && typeof inboxStore === "object" ? inboxStore : {};
    writeJson(JOBS_KEY, allJobs);
    writeJson(POSTS_KEY, allPosts);
    writeJson(INBOX_KEY, inboxStore);
    updateSalaryState();
    const fallback = createFallbackAvatar();
    navAvatar.src = fallback;
    accountAvatar.src = fallback;

    if (session && session.email && authToken) {
        try {
            const me = await apiRequest("/auth/me");
            if (me && me.user) {
                users[me.user.email] = me.user;
                writeJson(USERS_KEY, users);
                session = { email: me.user.email };
                writeJson(SESSION_KEY, session);

                showScreen("app-screen");
                const user = me.user;
                welcomeText.textContent = `Bienvenue ${user.firstname} ${user.lastname}`;
                renderSessionProfileVisuals();
                contactPhoneInput.value = user.phone || "";
                updateAppVisibilityByRole();
                renderAccountSummary();
                renderJobs();
                renderPosts();
                renderInbox();
                await loadJobs();
                return;
            }
        } catch {
            // fall back to login screen
        }
    }

    authToken = "";
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(SESSION_KEY);
    showScreen("auth-screen");
}

void bootstrap();


