(() => {
  "use strict";

  const cfg = window.XEVON_ACCOUNTS || {};
  const SUPABASE_URL = String(cfg.supabaseUrl || "").trim().replace(/\/+$/, "");
  const SUPABASE_KEY = String(cfg.supabaseKey || "").trim();
  const SESSION_KEY = cfg.sessionKey || "xevon.session.v2";
  const AUTH_URL = SUPABASE_URL + "/auth/v1";
  const REST_URL = SUPABASE_URL + "/rest/v1";
  const READY = SUPABASE_URL.startsWith("https://") && SUPABASE_KEY.startsWith("sb_publishable_");

  const roleRank = { reg: 1, dev: 2, staff: 3, owner: 4 };
  const roleInfo = {
    reg: {
      label: "Regular",
      title: "Regular account",
      text: "Keys, downloads and server news.",
      items: ["Free and lifetime keys", "Windows download", "Discord support"],
    },
    dev: {
      label: "Dev",
      title: "Dev account",
      text: "Build and release tools, plus everything in a regular account.",
      items: ["Release desk", "Update file template", "Every regular feature"],
    },
    staff: {
      label: "Staff",
      title: "Staff account",
      text: "Team overview and staff links, plus everything in a regular account.",
      items: ["Team overview", "Staff links", "Every regular feature"],
    },
    owner: {
      label: "Owner",
      title: "Owner account",
      text: "Build upload and every other tool.",
      items: ["Upload builds", "Release desk", "Team overview"],
    },
  };

  const $ = (id) => document.getElementById(id);
  const authPanel = $("authPanel");
  const dashboard = $("dashboard");
  const accountHero = $("accountHero");
  const tabSignin = $("tabSignin");
  const tabCreate = $("tabCreate");
  const signinForm = $("signinForm");
  const createForm = $("createForm");
  const signinStatus = $("signinStatus");
  const createStatus = $("createStatus");
  const signinButton = $("signinButton");
  const createButton = $("createButton");
  const remember = $("remember");
  const rememberCreate = $("rememberCreate");
  const teamStats = $("teamStats");
  const teamList = $("teamList");

  let fails = 0;
  let lockUntil = 0;
  let currentSession = null;
  let memorySession = null;

  function setStatus(element, text, type) {
    element.textContent = text;
    element.className = "acct-status" + (type ? " is-" + type : "");
  }

  function showTab(which, focusTab = false) {
    const create = which === "create";
    tabSignin.setAttribute("aria-selected", String(!create));
    tabCreate.setAttribute("aria-selected", String(create));
    tabSignin.tabIndex = create ? -1 : 0;
    tabCreate.tabIndex = create ? 0 : -1;
    signinForm.hidden = create;
    createForm.hidden = !create;
    const target = focusTab
      ? create
        ? tabCreate
        : tabSignin
      : create
        ? $("createName")
        : $("signinEmail");
    target.focus();
  }

  tabSignin.addEventListener("click", () => showTab("signin"));
  tabCreate.addEventListener("click", () => showTab("create"));

  document.querySelector(".acct-tabs").addEventListener("keydown", (event) => {
    const tabs = [tabSignin, tabCreate];
    const index = tabs.indexOf(document.activeElement);
    if (index === -1) return;
    let next = null;
    if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    if (next === null) return;
    event.preventDefault();
    showTab(next === 1 ? "create" : "signin", true);
  });

  // Session storage

  function readStored() {
    if (memorySession) return memorySession;
    try {
      const raw = localStorage.getItem(SESSION_KEY) || sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || typeof data.token !== "string" || typeof data.uid !== "string") return null;
      return data;
    } catch {
      return null;
    }
  }

  function clearStored() {
    memorySession = null;
    try {
      localStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      /* Storage is not open. Keep going with the memory copy. */
    }
  }

  function writeStored(session) {
    memorySession = session;
    try {
      localStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(SESSION_KEY);
      (session.remember ? localStorage : sessionStorage).setItem(SESSION_KEY, JSON.stringify(session));
    } catch {
      /* Storage is not open. Keep going with the memory copy. */
    }
  }

  function toSession(data, prev = null) {
    if (!data || typeof data.access_token !== "string" || !data.access_token) return null;
    const who = data.user && typeof data.user.id === "string" ? data.user : prev;
    if (!who) return null;
    const uid = who.id || (prev ? prev.uid : "");
    if (!uid) return null;
    const expAt = Number(data.expires_at);
    const expiresIn = Number(data.expires_in);
    const exp = expAt > 0 ? (expAt > 1e12 ? expAt : expAt * 1000) : Date.now() + (expiresIn > 0 ? expiresIn : 3600) * 1000;
    return {
      token: data.access_token,
      refresh: typeof data.refresh_token === "string" ? data.refresh_token : prev && prev.refresh ? prev.refresh : "",
      exp,
      uid,
      email: typeof who.email === "string" ? who.email : prev ? prev.email : "",
      remember: prev ? prev.remember !== false : true,
    };
  }

  // Supabase API helpers

  async function authFetch(path, { method = "GET", body, token } = {}) {
    const headers = { apikey: SUPABASE_KEY };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (token) headers.Authorization = "Bearer " + token;
    const res = await fetch(AUTH_URL + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  }

  async function restFetch(path, { method = "GET", body, token } = {}) {
    const headers = { apikey: SUPABASE_KEY, Authorization: "Bearer " + (token || SUPABASE_KEY) };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(REST_URL + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  }

  function errorCode(data) {
    if (!data || typeof data !== "object") return "";
    return String(data.error_code || data.code || data.error || "").toLowerCase();
  }

  function errorText(data) {
    if (!data || typeof data !== "object") return "";
    return String(data.msg || data.message || data.error_description || "").toLowerCase();
  }

  function isBadPassword(data) {
    const code = errorCode(data);
    const msg = errorText(data);
    return code === "invalid_credentials" || msg.includes("invalid login credentials");
  }

  function signInError(data) {
    const code = errorCode(data);
    const msg = errorText(data);
    if (isBadPassword(data)) {
      return "Email or password is not correct.";
    }
    if (code === "email_not_confirmed" || msg.includes("email not confirmed")) {
      return "Confirm your email first. Check your inbox for the link.";
    }
    if (code.includes("rate_limit") || msg.includes("rate limit") || msg.includes("too many")) {
      return "Too many tries. Wait a minute and try again.";
    }
    return "Could not sign in. Try again.";
  }

  function signUpError(data) {
    const code = errorCode(data);
    const msg = errorText(data);
    if (code === "user_already_exists" || code === "email_exists" || msg.includes("already registered") || msg.includes("already been registered")) {
      return "This email already has an account. Sign in.";
    }
    if (code === "weak_password" || msg.includes("password")) {
      return "The password is too weak. Use 8 or more characters, a letter and a number.";
    }
    if (code === "signup_disabled") return "New accounts are closed right now.";
    if (code === "email_address_invalid" || code === "validation_failed") return "Check the email address and try again.";
    if (code.includes("rate_limit") || msg.includes("rate limit") || msg.includes("too many")) {
      return "Too many tries. Wait a minute and try again.";
    }
    return "Could not make the account. Try again.";
  }

  function sessionExpired(session) {
    return !(Number(session.exp) > Date.now() + 60000);
  }

  async function getSession() {
    const stored = readStored();
    if (!stored) return null;
    if (!sessionExpired(stored)) return stored;
    if (!stored.refresh) {
      clearStored();
      return null;
    }
    try {
      const res = await authFetch("/token?grant_type=refresh_token", {
        method: "POST",
        body: { refresh_token: stored.refresh },
      });
      if (!res.ok) {
        clearStored();
        return null;
      }
      const next = toSession(res.data, stored);
      if (!next) {
        clearStored();
        return null;
      }
      writeStored(next);
      return next;
    } catch {
      return stored;
    }
  }

  async function codeRole(code) {
    const res = await restFetch("/rpc/xevon_code_role", { method: "POST", body: { p_code: code } });
    if (!res.ok) throw new Error("code check");
    return typeof res.data === "string" && roleRank[res.data] ? res.data : null;
  }

  async function loadProfile(session) {
    const res = await restFetch(
      "/profiles?id=eq." + encodeURIComponent(session.uid) + "&select=id,name,role,created_at",
      { token: session.token }
    );
    if (!res.ok) {
      const err = new Error("profile");
      err.status = res.status;
      throw err;
    }
    const row = Array.isArray(res.data) ? res.data[0] : null;
    if (!row || typeof row.name !== "string" || !roleRank[row.role]) {
      throw new Error("profile");
    }
    return { name: row.name || "User", role: row.role };
  }

  function renderTeam(rows) {
    const accounts = rows.filter((a) => a && typeof a.name === "string" && roleRank[a.role]);
    teamStats.replaceChildren();
    teamList.replaceChildren();

    const count = (role) => accounts.filter((a) => a.role === role).length;
    [["All", accounts.length], ["Owner", count("owner")], ["Staff", count("staff")], ["Dev", count("dev")], ["Regular", count("reg")]].forEach(
      ([label, value]) => {
        const pill = document.createElement("span");
        pill.className = "stat-pill";
        const strong = document.createElement("strong");
        strong.textContent = String(value);
        pill.append(strong, " " + label);
        teamStats.append(pill);
      }
    );

    if (!accounts.length) {
      const empty = document.createElement("li");
      empty.className = "team-empty";
      empty.textContent = "No accounts yet.";
      teamList.append(empty);
      return;
    }

    accounts
      .slice()
      .sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")))
      .forEach((account) => {
        const row = document.createElement("li");
        row.className = "team-row";
        const name = document.createElement("span");
        name.className = "team-name";
        name.textContent = account.name;
        const badge = document.createElement("span");
        badge.className = "role-badge role-" + account.role;
        badge.textContent = roleInfo[account.role].label;
        row.append(name, badge);
        teamList.append(row);
      });
  }

  async function loadTeam(session) {
    teamStats.replaceChildren();
    teamList.replaceChildren();
    const wait = document.createElement("li");
    wait.className = "team-empty";
    wait.textContent = "Loading...";
    teamList.append(wait);
    try {
      const res = await restFetch("/profiles?select=id,name,role,created_at&order=created_at.asc", {
        token: session.token,
      });
      if (!res.ok) throw new Error("team");
      if (currentSession !== session) return;
      renderTeam(Array.isArray(res.data) ? res.data : []);
    } catch {
      if (currentSession !== session) return;
      teamList.replaceChildren();
      const err = document.createElement("li");
      err.className = "team-empty";
      err.textContent = "Could not load the team list. Reload the page to try again.";
      teamList.append(err);
    }
  }

  function enter(profile, session, focusHeading = false) {
    accountHero.hidden = true;
    authPanel.hidden = true;
    dashboard.hidden = false;

    $("dashName").textContent = profile.name;
    $("dashEmail").textContent = session.email;

    const badge = $("dashRole");
    badge.className = "role-badge role-" + profile.role;
    badge.textContent = roleInfo[profile.role].label;

    const info = roleInfo[profile.role];
    $("accessTitle").textContent = info.title;
    $("accessText").textContent = info.text;

    const list = $("accessList");
    list.replaceChildren();
    info.items.forEach((item) => {
      const li = document.createElement("li");
      li.textContent = item;
      list.append(li);
    });

    const rank = roleRank[profile.role];
    document.querySelectorAll("[data-min-role]").forEach((section) => {
      section.hidden = rank < roleRank[section.dataset.minRole];
    });

    if (rank >= roleRank.staff) {
      loadTeam(session);
    } else {
      teamStats.replaceChildren();
      teamList.replaceChildren();
    }

    document.title = "Your account — Xevon";
    window.scrollTo(0, 0);
    if (focusHeading) $("dash-title").focus({ preventScroll: true });
  }

  async function enterAccount(session, statusEl, focusHeading = false) {
    const targetStatus = statusEl || signinStatus;
    let profile;
    try {
      profile = await loadProfile(session);
    } catch (err) {
      if (err && (err.status === 401 || err.status === 403)) clearStored();
      setStatus(targetStatus, "Could not load your account profile. Try again later.", "error");
      return false;
    }
    currentSession = session;
    enter(profile, session, focusHeading);
    return true;
  }

  function exit() {
    currentSession = null;
    accountHero.hidden = false;
    dashboard.hidden = true;
    authPanel.hidden = false;
    signinForm.reset();
    createForm.reset();
    remember.checked = true;
    rememberCreate.checked = true;
    setStatus(signinStatus, "", "");
    setStatus(createStatus, "", "");
    teamStats.replaceChildren();
    teamList.replaceChildren();
    document.title = "Your account — Xevon";
    showTab("signin");
    window.scrollTo(0, 0);
  }

  function registerFail() {
    fails += 1;
    if (fails >= MAX_FAILS) {
      fails = 0;
      lockUntil = Date.now() + LOCK_MS;
      setStatus(signinStatus, "Too many tries. Wait 30 seconds.", "error");
      return true;
    }
    return false;
  }

  const MAX_FAILS = 5;
  const LOCK_MS = 30000;

  $("signOut").addEventListener("click", async () => {
    const session = currentSession || readStored();
    clearStored();
    exit();
    if (session && session.token) {
      try {
        await authFetch("/logout", { method: "POST", token: session.token });
      } catch {
        /* The session is gone from this browser. That is enough to sign out. */
      }
    }
  });

  createForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setStatus(createStatus, "", "");

    if (!READY) {
      setStatus(createStatus, "Accounts are not set up yet. Try again later.", "error");
      return;
    }

    const name = $("createName").value.trim();
    const email = $("createEmail").value.trim().toLowerCase();
    const password = $("createPassword").value;
    const repeat = $("createPassword2").value;
    const code = $("createCode").value.trim().toUpperCase();

    if (name.length < 2) {
      setStatus(createStatus, "Add a name with 2 or more characters.", "error");
      $("createName").focus();
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setStatus(createStatus, "Add a valid email.", "error");
      $("createEmail").focus();
      return;
    }
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      setStatus(createStatus, "The password needs 8 or more characters, a letter and a number.", "error");
      $("createPassword").focus();
      return;
    }
    if (password !== repeat) {
      setStatus(createStatus, "The passwords do not match.", "error");
      $("createPassword2").focus();
      return;
    }

    createButton.disabled = true;
    createButton.textContent = "Working...";
    try {
      if (code) {
        let role = null;
        try {
          role = await codeRole(code);
        } catch {
          setStatus(createStatus, "Could not check the team code. Try again.", "error");
          $("createCode").focus();
          return;
        }
        if (!role) {
          setStatus(createStatus, "That team code is not valid.", "error");
          $("createCode").focus();
          return;
        }
      }

      const redirect = new URL("./", window.location.href).href;
      const res = await authFetch("/signup?redirect_to=" + encodeURIComponent(redirect), {
        method: "POST",
        body: { email, password, data: { name, code } },
      });
      if (!res.ok) {
        setStatus(createStatus, signUpError(res.data), "error");
        return;
      }

      const session = toSession(res.data);
      if (!session) {
        createForm.reset();
        showTab("signin");
        $("signinEmail").value = email;
        setStatus(signinStatus, "Account made. Check your email and click the link to confirm it.", "ok");
        return;
      }

      session.remember = rememberCreate.checked;
      writeStored(session);
      createForm.reset();
      await enterAccount(session, createStatus, true);
    } catch {
      setStatus(createStatus, "Could not make the account. Check your connection and try again.", "error");
    } finally {
      createButton.disabled = false;
      createButton.textContent = "Create account";
    }
  });

  signinForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    setStatus(signinStatus, "", "");

    if (!READY) {
      setStatus(signinStatus, "Accounts are not set up yet. Try again later.", "error");
      return;
    }

    if (Date.now() < lockUntil) {
      const wait = Math.ceil((lockUntil - Date.now()) / 1000);
      setStatus(signinStatus, `Too many tries. Wait ${wait} seconds.`, "error");
      return;
    }

    const email = $("signinEmail").value.trim().toLowerCase();
    const password = $("signinPassword").value;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password) {
      setStatus(signinStatus, "Add your email and password.", "error");
      return;
    }

    signinButton.disabled = true;
    signinButton.textContent = "Checking...";
    try {
      const res = await authFetch("/token?grant_type=password", {
        method: "POST",
        body: { email, password },
      });
      if (!res.ok) {
        if ((res.status === 400 || res.status === 401) && isBadPassword(res.data)) {
          if (registerFail()) return;
        }
        setStatus(signinStatus, signInError(res.data), "error");
        return;
      }
      const session = toSession(res.data);
      if (!session) {
        setStatus(signinStatus, "Could not sign in. Try again.", "error");
        return;
      }
      session.remember = remember.checked;
      writeStored(session);
      fails = 0;
      const entered = await enterAccount(session, signinStatus, true);
      if (entered) signinForm.reset();
    } catch {
      setStatus(signinStatus, "Could not sign in. Check your connection and try again.", "error");
    } finally {
      signinButton.disabled = false;
      signinButton.textContent = "Sign in";
    }
  });

  $("copyManifest").addEventListener("click", async () => {
    const button = $("copyManifest");
    const text = $("manifest").textContent;
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = "Copied";
    } catch {
      button.textContent = "Select the text and copy";
    }
    setTimeout(() => {
      button.textContent = "Copy update file";
    }, 2200);
  });

  const OWNER_REPO = "opiumyyy/Xevon";
  const OWNER_EXE_MAX = 300 * 1024 * 1024;
  const ownerFile = { hash: "" };

  const buildFile = $("buildFile");
  const fileInfo = $("fileInfo");
  const buildVersion = $("buildVersion");
  const buildTag = $("buildTag");
  const buildNotes = $("buildNotes");
  const makeVersion = $("makeVersion");
  const copyVersion = $("copyVersion");
  const versionFile = $("versionFile");
  const makeStatus = $("makeStatus");

  const sizeText = (bytes) =>
    bytes >= 1024 * 1024
      ? (bytes / (1024 * 1024)).toFixed(1) + " MB"
      : Math.max(1, Math.round(bytes / 1024)) + " KB";

  const clearVersionFile = () => {
    versionFile.hidden = true;
    copyVersion.disabled = true;
    setStatus(makeStatus, "", "");
  };

  buildFile.addEventListener("change", async () => {
    ownerFile.hash = "";
    clearVersionFile();
    const file = buildFile.files && buildFile.files[0];
    if (!file) {
      fileInfo.textContent = "No file picked.";
      return;
    }
    if (!/\.exe$/i.test(file.name)) {
      fileInfo.textContent = "Pick the .exe setup file.";
      buildFile.value = "";
      return;
    }
    if (file.size > OWNER_EXE_MAX) {
      fileInfo.textContent = "This file is too big to check here. GitHub takes files up to 2 GB.";
      buildFile.value = "";
      return;
    }
    fileInfo.textContent = "Checking " + file.name + " ...";
    try {
      const buffer = await file.arrayBuffer();
      const digest = await crypto.subtle.digest("SHA-256", buffer);
      const hash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
      ownerFile.hash = hash;
      fileInfo.textContent = file.name + " \u00b7 " + sizeText(file.size) + " \u00b7 SHA-256 " + hash;
    } catch {
      fileInfo.textContent = "Could not read the file. Try again.";
    }
  });

  [buildVersion, buildTag, buildNotes].forEach((input) => {
    input.addEventListener("input", clearVersionFile);
  });

  makeVersion.addEventListener("click", () => {
    setStatus(makeStatus, "", "");
    if (!ownerFile.hash) {
      setStatus(makeStatus, "Pick the .exe first.", "error");
      buildFile.focus();
      return;
    }
    const version = buildVersion.value.trim();
    if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) {
      setStatus(makeStatus, "Add a version like 1.1.0.", "error");
      buildVersion.focus();
      return;
    }
    const tag = buildTag.value.trim() || "v" + version;
    if (!/^[A-Za-z0-9._-]{1,40}$/.test(tag)) {
      setStatus(makeStatus, "Use a tag like v1.1.0. Letters, numbers, dots and dashes only.", "error");
      buildTag.focus();
      return;
    }
    const base = "https://github.com/" + OWNER_REPO + "/releases/download/" + tag + "/";
    const data = {
      version,
      setup: base + "XevonSetup.exe",
      url: base + "Xevon-" + version + ".zip",
      sha256: ownerFile.hash,
      notes: buildNotes.value.trim() || "Update notes",
    };
    versionFile.textContent = JSON.stringify(data, null, 2) + "\n";
    versionFile.hidden = false;
    copyVersion.disabled = false;
    setStatus(makeStatus, "The version file is ready. Copy it and put it at xevon/version.json.");
  });

  copyVersion.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(versionFile.textContent);
      copyVersion.textContent = "Copied";
    } catch {
      copyVersion.textContent = "Select the text and copy";
    }
    setTimeout(() => {
      copyVersion.textContent = "Copy version file";
    }, 2200);
  });

  // Page start

  function readHashParams() {
    const raw = String(window.location.hash || "").replace(/^#/, "");
    if (!raw) return null;
    const params = new URLSearchParams(raw);
    return params.has("access_token") || params.has("error") || params.has("error_code") ? params : null;
  }

  async function sessionFromLink(params) {
    const token = params.get("access_token");
    if (!token) return null;
    const res = await authFetch("/user", { token });
    if (!res.ok || !res.data || typeof res.data.id !== "string") return null;
    return toSession({
      access_token: token,
      refresh_token: params.get("refresh_token") || "",
      expires_at: params.get("expires_at"),
      expires_in: params.get("expires_in"),
      user: { id: res.data.id, email: res.data.email },
    });
  }

  function clearOldLocalAccounts() {
    try {
      localStorage.removeItem("xevon.accounts.v1");
      localStorage.removeItem("xevon.session.v1");
      sessionStorage.removeItem("xevon.session.v1");
    } catch {
      /* Storage is not open. Nothing to clear. */
    }
  }

  function showLinkError(message) {
    if (!dashboard.hidden) {
      currentSession = null;
      dashboard.hidden = true;
      authPanel.hidden = false;
      accountHero.hidden = false;
      teamStats.replaceChildren();
      teamList.replaceChildren();
    }
    showTab("signin");
    setStatus(signinStatus, message, "error");
  }

  let handlingHash = false;

  async function handleAuthHash() {
    if (handlingHash) return false;
    const params = readHashParams();
    if (!params) return false;
    handlingHash = true;
    try {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      const code = String(params.get("error_code") || params.get("error") || "");
      if (code) {
        const text = code + " " + String(params.get("error_description") || "");
        showLinkError(
          /expired/i.test(text)
            ? "This email link has expired. Sign in, or make the account again."
            : "This email link is not valid. Sign in, or make the account again."
        );
        return true;
      }
      if (!params.get("access_token")) return true;
      let session = null;
      try {
        session = await sessionFromLink(params);
      } catch {
        showLinkError("Could not check your email link. Sign in to try again.");
        return true;
      }
      if (!session) {
        showLinkError("This email link is not valid. Sign in, or make the account again.");
        return true;
      }
      writeStored(session);
      await enterAccount(session, signinStatus);
      return true;
    } finally {
      handlingHash = false;
    }
  }

  async function start() {
    clearOldLocalAccounts();

    if (!READY) {
      setStatus(signinStatus, "Accounts are not set up yet. Try again later.", "error");
      setStatus(createStatus, "Accounts are not set up yet. Try again later.", "error");
      return;
    }

    if (await handleAuthHash()) return;

    const session = await getSession();
    if (!session) return;
    await enterAccount(session, signinStatus);
  }

  window.addEventListener("hashchange", () => {
    handleAuthHash();
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start);
  } else {
    start();
  }
})();
