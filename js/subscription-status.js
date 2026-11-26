
import { app, auth } from "./firebase.js";

import {
    onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js";

import {
    getFirestore,
    doc,
    onSnapshot
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js";

const db = getFirestore(app);

const status = document.getElementById("subscription-status");
const description = document.getElementById("subscription-description");
const button = document.getElementById("manage-subscription");

const API_URL = "http://localhost:3000";

let unsubscribe = null;
let currentUser = null;
let hasSubscription = false;
let openingPortal = false;
let authGeneration = 0;

function updateStatus(label, text, enabled = false) {
    status.textContent = label;
    description.textContent = text;
    hasSubscription = enabled;
    button.disabled = !enabled || openingPortal;
}

function formatDate(value) {
    if (!value) {
        return null;
    }

    let date;

    if (typeof value.toDate === "function") {
        date = value.toDate();
    } else if (typeof value.seconds === "number") {
        date = new Date(value.seconds * 1000);
    } else {
        date = new Date(value);
    }

    if (Number.isNaN(date.getTime())) {
        return null;
    }

    return new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric"
    }).format(date);
}

async function synchronizeSubscription(user, generation) {
    try {
        const token = await user.getIdToken();

        if (
            generation !== authGeneration ||
            auth.currentUser?.uid !== user.uid
        ) {
            return;
        }

        const response = await fetch(
            `${API_URL}/api/sync-subscription`,
            {
                method: "POST",
                headers: {
                    "Authorization": `Bearer ${token}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({})
            }
        );

        const result = await response.json();

        if (
            generation !== authGeneration ||
            auth.currentUser?.uid !== user.uid
        ) {
            return;
        }

        if (!response.ok) {
            console.warn(
                "Subscription synchronization:",
                result.message || response.status
            );
            return;
        }

        console.log(
            "Loopy Plus subscription synchronized:",
            result.subscription
        );
    } catch (error) {
        console.warn(
            "Could not synchronize subscription:",
            error
        );
    }
}

updateStatus(
    "Loading...",
    "Checking your Loopy Plus subscription."
);

onAuthStateChanged(auth, (user) => {
    authGeneration++;
    const generation = authGeneration;

    if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
    }

    currentUser = user;
    hasSubscription = false;
    button.disabled = true;

    if (!user) {
        updateStatus(
            "Not signed in",
            "Log in to view your Loopy Plus subscription."
        );
        return;
    }

    updateStatus(
        "Loading...",
        "Checking your Loopy Plus subscription."
    );

    unsubscribe = onSnapshot(
        doc(db, "users", user.uid),
        (snapshot) => {
            if (
                generation !== authGeneration ||
                auth.currentUser?.uid !== user.uid
            ) {
                return;
            }

            if (!snapshot.exists()) {
                updateStatus(
                    "Not active",
                    "You do not have an active Loopy Plus subscription."
                );
                return;
            }

            const data = snapshot.data();
            const canManage = Boolean(data.stripeCustomerId);
            const cancelDate = formatDate(data.loopyPlusCancelAt);

            if (
                data.loopyPlusActive === true &&
                ["active", "trialing"].includes(data.loopyPlusStatus)
            ) {
                if (cancelDate) {
                    updateStatus(
                        "Ending soon",
                        `Your Loopy Plus subscription will remain active until ${cancelDate}. It will not renew automatically.`,
                        canManage
                    );
                } else {
                    updateStatus(
                        "Active",
                        "Your Loopy Plus subscription is active! Enjoy your benefits.",
                        canManage
                    );
                }

                return;
            }

            if (data.loopyPlusStatus === "past_due") {
                updateStatus(
                    "Payment required",
                    "Your subscription payment needs attention.",
                    canManage
                );
                return;
            }

            if (data.loopyPlusStatus === "canceled") {
                updateStatus(
                    "Canceled",
                    "Your Loopy Plus subscription has ended.",
                    canManage
                );
                return;
            }

            updateStatus(
                "Not active",
                "Get Loopy Plus for €4.79 per month.",
                canManage
            );
        },
        (error) => {
            console.error("Subscription status error:", error);

            updateStatus(
                "Unavailable",
                "Could not load your subscription status."
            );
        }
    );

    synchronizeSubscription(user, generation);
});

button.addEventListener("click", async () => {
    if (!currentUser || !hasSubscription || openingPortal) {
        return;
    }

    openingPortal = true;
    button.disabled = true;
    button.textContent = "Opening...";

    try {
        const user = currentUser;
        const token = await user.getIdToken();

        if (auth.currentUser?.uid !== user.uid) {
            throw new Error(
                "Your account changed. Please try again."
            );
        }

        const response = await fetch(
            `${API_URL}/api/create-portal-session`,
            {
                method: "POST",
                headers: {
                    "Authorization": `Bearer ${token}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({})
            }
        );

        const result = await response.json();

        if (!response.ok) {
            throw new Error(
                result.message ||
                "Could not open subscription management."
            );
        }

        if (
            typeof result.url !== "string" ||
            !result.url.startsWith("https://billing.stripe.com/")
        ) {
            throw new Error("Invalid Stripe portal URL.");
        }

        window.location.assign(result.url);
    } catch (error) {
        console.error("Customer Portal error:", error);

        alert(
            error.message ||
            "Could not open subscription management."
        );
    } finally {
        openingPortal = false;
        button.textContent = "Manage subscription";
        button.disabled = !hasSubscription;
    }
});
