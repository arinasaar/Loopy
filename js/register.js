import {
    createUserWithEmailAndPassword,
    sendEmailVerification,
    updateProfile
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js";

import { app, auth } from "./firebase.js";

import {
    getFirestore,
    doc,
    getDoc,
    runTransaction,
    serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js";

const db = getFirestore(app);

auth.languageCode = "en";

const form = document.getElementById("register-form");
const button = document.getElementById("register-button");
const message = document.getElementById("register-message");
const resendButton = document.getElementById(
    "resend-verification-button"
);

const registrationErrors = {
    "auth/email-already-in-use":
        "This email is already registered. Proceed to login.",

    "auth/invalid-email":
        "Check your email address.",

    "auth/weak-password":
        "The password is too simple.",

    "auth/password-does-not-meet-requirements":
        "The password does not meet Firebase project requirements.",

    "auth/network-request-failed":
        "Check your internet connection.",

    "auth/operation-not-allowed":
        "Email registration is currently unavailable.",

    "auth/too-many-requests":
        "Too many attempts. Try again later.",

    "nickname-taken":
        "This nickname is already taken. Choose another one."
};

let registeredUser = null;
let registering = false;
let resendTimer = null;

/**
 * Displays a message and its visual status.
 */
function showMessage(text = "", error = false) {
    message.textContent = text;
    message.className = text
        ? error ? "error" : "success"
        : "";
}

/**
 * Updates the registration button for the current state.
 */
function updateRegisterButton() {
    button.disabled = registering || Boolean(registeredUser);

    button.textContent = registeredUser
        ? "Account created"
        : registering
            ? "Creating account..."
            : "Create account";
}

/**
 * Reads and normalizes registration fields.
 */
function getFormData() {
    return {
        fullName: document.getElementById("full-name").value.trim(),
        nickname: document.getElementById("nickname")
            .value.trim().toLowerCase(),
        email: document.getElementById("email").value.trim(),
        password: document.getElementById("password").value,
        confirmation: document.getElementById("confirm-password").value
    };
}

/**
 * Returns a validation message, or an empty string for valid input.
 */
function validateFormData(data) {
    if (data.fullName.length < 2 || data.fullName.length > 80) {
        return "Enter your full name (2–80 characters).";
    }

    if (!/^[a-z0-9_]{3,20}$/.test(data.nickname)) {
        return (
            "Nickname must contain 3–20 English letters, " +
            "numbers or underscores."
        );
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) {
        return "Enter a valid email address.";
    }

    if (
        data.password.length < 8
        || !/[a-z]/.test(data.password)
        || !/[A-Z]/.test(data.password)
        || !/[0-9]/.test(data.password)
    ) {
        return (
            "Use at least 8 characters, including an uppercase letter, " +
            "a lowercase letter and a number."
        );
    }

    if (data.password !== data.confirmation) {
        return "Passwords do not match.";
    }

    return "";
}

/**
 * Creates an error for an unavailable nickname.
 */
function nicknameTakenError() {
    const error = new Error(registrationErrors["nickname-taken"]);
    error.code = "nickname-taken";

    return error;
}

/**
 * Checks nickname availability before creating an account.
 * The transaction repeats this check to handle simultaneous registrations.
 */
async function checkNicknameAvailability(nickname) {
    let snapshot;

    try {
        snapshot = await getDoc(doc(db, "nicknames", nickname));
    } catch (error) {
        console.error("Nickname availability check failed:", error);

        throw new Error(
            "Could not check nickname availability. Please try again."
        );
    }

    if (snapshot.exists()) {
        throw nicknameTakenError();
    }
}

/**
 * Saves profile details and reserves the nickname atomically.
 */
async function saveRegistrationProfile(user, data) {
    const nicknameRef = doc(db, "nicknames", data.nickname);
    const userRef = doc(db, "users", user.uid);

    await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(nicknameRef);

        if (snapshot.exists() && snapshot.data().uid !== user.uid) {
            throw nicknameTakenError();
        }

        if (!snapshot.exists()) {
            transaction.set(nicknameRef, {
                uid: user.uid
            });
        }

        transaction.set(userRef, {
            name: data.fullName,
            nickname: data.nickname,
            updatedAt: serverTimestamp()
        }, { merge: true });
    });
}

/**
 * Runs one post-registration step and collects a warning if it fails.
 */
async function attemptRegistrationStep(
    action,
    warnings,
    warningText,
    logText
) {
    try {
        await action();
    } catch (error) {
        warnings.push(
            typeof warningText === "function"
                ? warningText(error)
                : warningText
        );

        console.error(logText, error);
    }
}

/**
 * Completes independent steps without reporting account creation as failed.
 */
async function completeRegistration(user, data) {
    const warnings = [];

    await attemptRegistrationStep(
        () => saveRegistrationProfile(user, data),
        warnings,
        (error) => error.code === "nickname-taken"
            ? "This nickname is already taken. Choose another one in settings."
            : "Your profile details could not be saved. Save them in settings.",
        "Registration profile save failed:"
    );

    await attemptRegistrationStep(
        () => updateProfile(user, {
            displayName: data.fullName
        }),
        warnings,
        "Your name could not be saved. You can update it in your profile.",
        "Profile name update failed:"
    );

    await attemptRegistrationStep(
        () => sendEmailVerification(user),
        warnings,
        "The verification email could not be sent. Use the resend button to retry.",
        "Verification email failed:"
    );

    return warnings;
}

/**
 * Temporarily disables email resending.
 * Uses a deadline so inactive browser tabs do not extend the countdown.
 */
function startResendCooldown() {
    clearInterval(resendTimer);

    const availableAt = Date.now() + 60000;

    function updateCooldown() {
        const secondsLeft = Math.max(
            0,
            Math.ceil((availableAt - Date.now()) / 1000)
        );

        resendButton.disabled = secondsLeft > 0;
        resendButton.textContent = secondsLeft > 0
            ? `Resend in ${secondsLeft}s`
            : "Resend verification email";

        if (secondsLeft === 0) {
            clearInterval(resendTimer);
            resendTimer = null;
        }
    }

    updateCooldown();
    resendTimer = setInterval(updateCooldown, 1000);
}

/**
 * Shows the registration result and enables the resend workflow.
 */
function finishRegistration(warnings) {
    if (warnings.length > 0) {
        showMessage(
            "Your account has been created. " +
            warnings.join(" ") +
            " No need to register again.",
            true
        );
    } else {
        showMessage(
            "Your account has been created! " +
            "Open your email and click the verification link. " +
            "Please also check your Spam folder."
        );
    }

    form.reset();
    resendButton.hidden = false;
    startResendCooldown();
}

/**
 * Validates the form, checks the nickname and creates an account.
 */
async function handleRegistration(event) {
    event.preventDefault();

    if (registering || registeredUser) {
        return;
    }

    showMessage();

    const data = getFormData();
    const validationError = validateFormData(data);

    if (validationError) {
        showMessage(validationError, true);
        return;
    }

    registering = true;
    updateRegisterButton();

    try {
        await checkNicknameAvailability(data.nickname);

        const result = await createUserWithEmailAndPassword(
            auth,
            data.email,
            data.password
        );

        registeredUser = result.user;

        const warnings = await completeRegistration(
            registeredUser,
            data
        );

        finishRegistration(warnings);
    } catch (error) {
        console.error("Registration failed:", error);

        if (registeredUser) {
            showMessage(
                "Your account has been created, but setup was interrupted. " +
                "Check your profile in settings. No need to register again.",
                true
            );

            resendButton.hidden = false;
            startResendCooldown();
        } else {
            showMessage(
                registrationErrors[error.code]
                    || error.message
                    || "Failed to create account.",
                true
            );

            if (error.code === "nickname-taken") {
                document.getElementById("nickname").focus();
            }
        }
    } finally {
        registering = false;
        updateRegisterButton();
    }
}

/**
 * Resends verification without creating another account.
 */
async function handleVerificationResend() {
    if (!registeredUser || resendButton.disabled) {
        return;
    }

    if (auth.currentUser?.uid !== registeredUser.uid) {
        showMessage(
            "Sign in to your registered account before requesting another email.",
            true
        );
        return;
    }

    resendButton.disabled = true;
    resendButton.textContent = "Sending...";

    try {
        await sendEmailVerification(registeredUser);

        showMessage(
            "Verification email sent. Check your inbox and Spam folder."
        );
    } catch (error) {
        showMessage(
            error.code === "auth/too-many-requests"
                ? "Too many attempts. Please wait before trying again."
                : "Could not send the email. Please try again.",
            true
        );

        console.error("Verification email resend failed:", error);
    } finally {
        startResendCooldown();
    }
}

form.addEventListener("submit", handleRegistration);
resendButton.addEventListener("click", handleVerificationResend);