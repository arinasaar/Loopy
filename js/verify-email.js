
import { auth } from "./firebase.js";

import {
    onAuthStateChanged,
    sendEmailVerification
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js";

onAuthStateChanged(auth, async (user) => {
    if (!user) {
        alert("Please log in to Loopy first.");
        return;
    }

    try {
        await user.reload();

        if (user.emailVerified) {
            alert("Your email is already verified!");
            return;
        }

        await sendEmailVerification(user);

        alert("Verification email sent! Check your inbox.");
    } catch (error) {
        console.error(error);
        alert("Error: " + error.message);
    }
});
