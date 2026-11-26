
import { auth } from "./firebase.js";

import {
    onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js";

const API_URL = "http://localhost:3000";
const SUCCESS_URL = "plus-success.html";

const form = document.getElementById("plus-payment-form");
const submitButton = document.getElementById("plus-submit");
const errorElement = document.getElementById("plus-payment-error");
const noteElement = document.getElementById("plus-payment-note");
const emailInput = document.getElementById("payment-email");
const firstNameInput = document.getElementById("first-name");
const lastNameInput = document.getElementById("last-name");

let stripe = null;
let elements = null;
let cardNumber = null;
let cardExpiry = null;
let cardCvc = null;
let currentUser = null;
let verifiedUser = false;
let paymentProcessing = false;
let paymentFinished = false;
let alreadySubscribed = false;
let initializationFailed = false;
let paymentError = "";

const fieldStates = {
    number: { complete: false, error: "" },
    expiry: { complete: false, error: "" },
    cvc: { complete: false, error: "" }
};

function showError(message) {
    errorElement.textContent = message || "";
}

function getFieldError() {
    return (
        fieldStates.number.error ||
        fieldStates.expiry.error ||
        fieldStates.cvc.error ||
        ""
    );
}

function refreshError() {
    showError(paymentError || getFieldError());
}

function allCardFieldsComplete() {
    return Object.values(fieldStates).every(
        field => field.complete
    );
}

function updateButton() {
    submitButton.disabled =
        !currentUser ||
        !verifiedUser ||
        !stripe ||
        !allCardFieldsComplete() ||
        paymentProcessing ||
        paymentFinished ||
        alreadySubscribed ||
        initializationFailed;

    if (paymentProcessing) {
        submitButton.textContent = "Processing payment...";
    } else if (alreadySubscribed) {
        submitButton.textContent = "Already subscribed";
    } else if (paymentFinished) {
        submitButton.textContent = "Payment completed";
    } else {
        submitButton.textContent = "Subscribe for €4.79 / month";
    }
}

function setProcessing(processing) {
    paymentProcessing = processing;
    updateButton();
}

async function readResponse(response) {
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
        throw new Error(
            data.message || "The request could not be completed."
        );
    }

    return data;
}

async function getFreshToken(user) {
    await user.reload();

    if (auth.currentUser?.uid !== user.uid) {
        throw new Error(
            "Your account changed. Please log in again."
        );
    }

    return user.getIdToken(true);
}

async function initializeStripe() {
    const response = await fetch(
        `${API_URL}/api/stripe-config`
    );

    const config = await readResponse(response);

    if (!window.Stripe) {
        throw new Error("Stripe.js could not be loaded.");
    }

    if (!config.publishableKey) {
        throw new Error("Stripe configuration is missing.");
    }

    stripe = window.Stripe(config.publishableKey);

    elements = stripe.elements({
        fonts: [
            {
                cssSrc: "https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600&display=swap"
            }
        ]
    });

    const style = {
        base: {
            color: "#252525",
            fontFamily: "DM Sans, sans-serif",
            fontSize: "15px",
            fontWeight: "400",
            "::placeholder": {
                color: "#999999"
            }
        },
        invalid: {
            color: "#D14343"
        }
    };

    cardNumber = elements.create("cardNumber", {
        style,
        showIcon: false,
        disableLink: true
    });

    cardExpiry = elements.create("cardExpiry", {
        style
    });

    cardCvc = elements.create("cardCvc", {
        style
    });

    const fields = [
        {
            element: cardNumber,
            selector: "#card-number-element",
            name: "number"
        },
        {
            element: cardExpiry,
            selector: "#card-expiry-element",
            name: "expiry"
        },
        {
            element: cardCvc,
            selector: "#card-cvc-element",
            name: "cvc"
        }
    ];

    for (const field of fields) {
        field.element.mount(field.selector);

        field.element.on("change", event => {
            fieldStates[field.name].complete = event.complete;
            fieldStates[field.name].error =
                event.error?.message || "";

            if (!paymentFinished) {
                paymentError = "";
            }

            refreshError();
            updateButton();
        });
    }

    updateButton();
}

async function checkLoopyUser(user) {
    const token = await getFreshToken(user);

    const response = await fetch(
        `${API_URL}/api/me`,
        {
            headers: {
                Authorization: `Bearer ${token}`
            }
        }
    );

    const data = await readResponse(response);

    if (!data.profileExists) {
        throw new Error("Loopy profile not found.");
    }

    return data;
}

async function verifySubscription(user) {
    const token = await getFreshToken(user);

    const response = await fetch(
        `${API_URL}/api/sync-subscription`,
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({})
        }
    );

    const data = await readResponse(response);

    return data.subscription?.active === true;
}

async function verifyAndRedirect(user) {
    noteElement.textContent =
        "Payment completed. Verifying your Loopy Plus subscription...";

    try {
        const active = await verifySubscription(user);

        if (auth.currentUser?.uid !== user.uid) {
            noteElement.textContent =
                "Your account changed. Please log in again.";
            return;
        }

        if (active) {
            paymentError = "";
            refreshError();

            noteElement.textContent =
                "Your Loopy Plus subscription is active!";

            window.location.replace(SUCCESS_URL);
            return;
        }

        noteElement.textContent =
            "Payment received. Subscription activation is still being verified. Please check your account settings.";
    } catch (error) {
        console.error(
            "Subscription verification failed:",
            error
        );

        noteElement.textContent =
            "Payment received, but subscription verification is temporarily unavailable. Please check your account settings.";
    }
}

onAuthStateChanged(auth, async user => {
    currentUser = null;
    verifiedUser = false;
    paymentFinished = false;
    alreadySubscribed = false;

    updateButton();

    if (!user) {
        paymentError =
            "Please log in to subscribe to Loopy Plus.";

        refreshError();
        return;
    }

    try {
        const data = await checkLoopyUser(user);

        if (auth.currentUser?.uid !== user.uid) {
            return;
        }

        currentUser = user;
        verifiedUser = true;

        if (user.email) {
            emailInput.value = user.email;
        }

        if (data.loopyPlusActive === true) {
            alreadySubscribed = true;

            noteElement.textContent =
                "You already have an active Loopy Plus subscription.";
        }

        paymentError = "";
        refreshError();
        updateButton();
    } catch (error) {
        paymentError = error.message;
        refreshError();
        updateButton();
    }
});

form.addEventListener("submit", async event => {
    event.preventDefault();

    if (
        paymentProcessing ||
        paymentFinished ||
        alreadySubscribed
    ) {
        return;
    }

    if (!currentUser || !verifiedUser || !stripe) {
        paymentError =
            "Payment is not ready. Please try again.";

        refreshError();
        return;
    }

    if (!allCardFieldsComplete()) {
        paymentError =
            getFieldError() ||
            "Please complete your card details.";

        refreshError();
        return;
    }

    if (!form.reportValidity()) {
        return;
    }

    setProcessing(true);

    paymentError = "";
    refreshError();

    noteElement.textContent =
        "Preparing secure payment...";

    try {
        const user = currentUser;
        const token = await getFreshToken(user);

        if (!user.emailVerified) {
            throw new Error(
                "Please verify your email before subscribing."
            );
        }

        const response = await fetch(
            `${API_URL}/api/create-subscription`,
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({})
            }
        );

        const data = await readResponse(response);

        if (!data.clientSecret) {
            throw new Error(
                "Payment confirmation is unavailable."
            );
        }

        noteElement.textContent =
            "Confirming payment...";

        const firstName = firstNameInput.value.trim();
        const lastName = lastNameInput.value.trim();
        const email = emailInput.value.trim();

        const result = await stripe.confirmCardPayment(
            data.clientSecret,
            {
                payment_method: {
                    card: cardNumber,
                    billing_details: {
                        name: `${firstName} ${lastName}`.trim(),
                        email
                    }
                }
            }
        );

        if (result.error) {
            throw new Error(
                result.error.message ||
                "Your payment was declined."
            );
        }

        const paymentStatus =
            result.paymentIntent?.status;

        if (paymentStatus === "succeeded") {
            paymentFinished = true;
            updateButton();

            await verifyAndRedirect(user);
        } else {
            paymentFinished = true;
            updateButton();

            noteElement.textContent =
                "Your payment is processing. Please check your subscription status before trying again.";
        }
    } catch (error) {
        if (paymentFinished) {
            console.error("Post-payment error:", error);

            noteElement.textContent =
                "Payment may have completed. Please check your subscription status before trying again.";
        } else {
            paymentError =
                error.message ||
                "Payment failed. Please try again.";

            refreshError();

            noteElement.textContent =
                "Secure payment powered by Stripe. Test mode.";
        }
    } finally {
        setProcessing(false);
    }
});

initializeStripe().catch(error => {
    initializationFailed = true;

    paymentError =
        error.message ||
        "Payment is temporarily unavailable.";

    refreshError();

    noteElement.textContent =
        "Payment is temporarily unavailable.";

    updateButton();
});
