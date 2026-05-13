const storageKey = "exam-portal-session";

function saveSession(session) {
  localStorage.setItem(storageKey, JSON.stringify(session));
}

function loadSession() {
  try {
    return JSON.parse(localStorage.getItem(storageKey));
  } catch (error) {
    return null;
  }
}

function clearSession() {
  localStorage.removeItem(storageKey);
}

function requireRole(role, redirectPath) {
  const session = loadSession();
  if (!session || session.role !== role) {
    window.location.href = redirectPath;
    return null;
  }
  return session;
}

function showStatus(elementId, message, type = "") {
  const node = document.getElementById(elementId);
  if (!node) return;

  node.textContent = message || "";
  node.className = `status ${type}`.trim();
}

async function postJson(url, body) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.message || "Request failed.");
  }

  return data;
}

function formatDate(dateValue) {
  if (!dateValue) return "-";
  return new Date(dateValue).toLocaleDateString("en-CA", {
    year: "numeric",
    month: "short",
    day: "2-digit"
  });
}
