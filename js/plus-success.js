
import { auth } from "./firebase.js";

import {
    onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js";

const API_URL = "http://localhost:3000";

const page = document.getElementById("plus-success-page");
const loading = document.getElementById("plus-success-loading");
const manageButton = document.getElementById("plus-success-manage");
const errorElement = document.getElementById("plus-success-error");

let currentUser = null;
let openingPortal = false;

function showError(message) {
    errorElement.textContent = message || "";
}

async function authenticatedRequest(user, endpoint) {
    const token = await user.getIdToken();

    const response = await fetch(`${API_URL}${endpoint}`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({})
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(
            data.message || "The request could not be completed."
        );
    }

    return data;
}

onAuthStateChanged(auth, async user => {
    currentUser = null;
    manageButton.disabled = true;
    page.hidden = true;
    loading.hidden = false;
    loading.textContent = "Checking your subscription...";

    if (!user) {
        window.location.replace("login.html");
        return;
    }

    try {
        const data = await authenticatedRequest(
            user,
            "/api/sync-subscription"
        );

        if (auth.currentUser?.uid !== user.uid) {
            return;
        }

        if (data.subscription?.active !== true) {
            loading.textContent =
                "Your Loopy Plus subscription is not active.";
            return;
        }

        currentUser = user;
        loading.hidden = true;
        page.hidden = false;
        manageButton.disabled = false;
        showError("");
    } catch (error) {
        console.error("Subscription verification failed:", error);

        loading.textContent =
            "Could not verify your subscription. Please try again later.";
    }
});

manageButton.addEventListener("click", async () => {
    if (!currentUser || openingPortal) {
        return;
    }

    openingPortal = true;
    manageButton.disabled = true;
    manageButton.textContent = "Opening...";
    showError("");

    try {
        const data = await authenticatedRequest(
            currentUser,
            "/api/create-portal-session"
        );

        if (!data.url) {
            throw new Error(
                "Subscription management is unavailable."
            );
        }

        const portalUrl = new URL(data.url);

        if (
            portalUrl.protocol !== "https:" ||
            portalUrl.hostname !== "billing.stripe.com"
        ) {
            throw new Error("Invalid subscription portal URL.");
        }

        window.location.assign(portalUrl.href);
    } catch (error) {
        console.error("Customer portal error:", error);

        showError(
            error.message ||
            "Could not open subscription management."
        );
    } finally {
        openingPortal = false;
        manageButton.disabled = !currentUser;
        manageButton.textContent = "Manage subscription";
    }
});
