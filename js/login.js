const form = document.getElementById("login-form");
const button = document.getElementById("login-button");
const message = document.getElementById("login-message");
const resetButton = document.getElementById("reset-password-button");

let resetPending = false;
let resetAvailableAt = 0;

async function setupLogin() {
    try {
        const [
            { auth },
            {
                signInWithEmailAndPassword,
                sendPasswordResetEmail,
                setPersistence,
                browserLocalPersistence
            }
        ] = await Promise.all([
            import("./firebase.js"),
            import(
                "https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js"
            )
        ]);

        resetButton.addEventListener("click", async () => {
    if (resetPending) {
        return;
    }

    const emailInput = form.elements.email;
    const email = emailInput.value.trim();

    emailInput.value = email;

    if (!emailInput.reportValidity()) {
        return;
    }

    const secondsLeft = Math.ceil(
        (resetAvailableAt - Date.now()) / 1000
    );

    if (secondsLeft > 0) {
        message.textContent =
            `Please wait ${secondsLeft} seconds before trying again.`;
        return;
    }

    resetPending = true;
    resetButton.disabled = true;
    resetButton.textContent = "Sending...";
    message.textContent = "";
    message.style.color = "#B42318";

    try {
        await sendPasswordResetEmail(auth, email);
        message.style.color = "#238636";

        message.textContent =
            "If an account uses this email, you will receive a password " +
            "reset link. Check your inbox and Spam folder.";
    } catch (error) {
        const errors = {
            "auth/invalid-email":
                "Enter a valid email address.",

            "auth/too-many-requests":
                "Too many attempts. Please try again later.",

            "auth/network-request-failed":
                "Could not connect. Check your internet and try again."
        };

        message.textContent =
            error.code === "auth/user-not-found"
                ? "If an account uses this email, you will receive a password reset link."
                : errors[error.code] ||
                    "Could not send the reset email. Please try again.";

        console.error("Password reset failed:", error);
    } finally {
        resetAvailableAt = Date.now() + 60000;
        resetPending = false;
        resetButton.disabled = false;
        resetButton.textContent = "Forgot password?";
    }
});

resetButton.disabled = false;

        form.addEventListener("submit", async (event) => {
            event.preventDefault();

            if (button.disabled) return;

            const email = form.elements.email.value.trim();
            const password = form.elements.password.value;

            message.textContent = "";
            message.style.color = "#B42318";
            button.disabled = true;
            button.textContent = "Logging in...";

            try {
                await setPersistence(auth, browserLocalPersistence);

                await signInWithEmailAndPassword(auth, email, password);

                window.location.replace("profile.html");
            } catch (error) {
                const errors = {
                    "auth/invalid-credential":
                        "Incorrect email or password.",
                    "auth/user-not-found":
                        "Incorrect email or password.",
                    "auth/wrong-password":
                        "Incorrect email or password.",
                    "auth/invalid-email":
                        "Enter a valid email address.",
                    "auth/user-disabled":
                        "This account has been disabled.",
                    "auth/too-many-requests":
                        "Too many attempts. Try again later.",
                    "auth/network-request-failed":
                        "Check your internet connection.",
                    "auth/operation-not-allowed":
                        "Email/password login is not enabled."
                };

                message.textContent =
                    errors[error.code] || "Could not log in. Try again.";

                button.disabled = false;
                button.textContent = "Log in";
                console.error(error.code);
            }
        });

        button.disabled = false;
        button.textContent = "Log in";
    } catch (error) {
        message.textContent =
            "Could not load login. Check Firebase settings and refresh.";
        button.textContent = "Unavailable";
        console.error(error);
    }
}

setupLogin();