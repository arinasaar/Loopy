import { app, auth } from "./firebase.js";

import {
    onAuthStateChanged,
    EmailAuthProvider,
    reauthenticateWithCredential,
    verifyBeforeUpdateEmail,
    updatePassword,
    signOut,
     deleteUser
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js";

import {
        getFirestore,
    doc,
    getDoc,
    setDoc,
    runTransaction,
    serverTimestamp,
    collection,
    query,
    where,
    getDocs
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js";

const db = getFirestore(app);

const $ = (id) => document.getElementById(id);

const form = $("settings-form");
const saveButton = $("save-settings");
const status = $("settings-status");

const firstName = $("first-name");
const lastName = $("last-name");
const telephone = $("telephone");
const email = $("email");

const currentPassword = $("current-password");
const newPassword = $("new-password");
const confirmPassword = $("confirm-password");

const chatNotifications = $("chat-notifications");

const nickname = $("nickname");
const passwordButton = $("change-password");

const informationStatus = $("information-status");
const deleteAccountButton = $("delete-account-button");
const deleteAccountStatus = $("delete-account-status");
const deleteAccountPassword = $("delete-account-password");
let activeStatus = status;

let currentUser = null;
let generation = 0;
let saving = false;
let loaded = false;

// Поля, которые можно редактировать.
const controls = [
    firstName,
    lastName,
    telephone,
    email,
    nickname,
    currentPassword,
    newPassword,
    confirmPassword,
    chatNotifications,
];

function message(text, error = false) {
    activeStatus.textContent = text;
    activeStatus.style.color = error ? "#b42318" : "#238636";

}

function lockForm(locked) {
    controls.forEach((control) => {
        control.disabled = locked;
    });

    saveButton.disabled = locked;
    passwordButton.disabled = locked;
    deleteAccountButton.disabled = locked;
    deleteAccountPassword.disabled = locked;
}

function clearPasswords() {
    currentPassword.value = "";
    newPassword.value = "";
    confirmPassword.value = "";
}

function text(value) {
    return typeof value === "string" ? value : "";
}

function checkAccount(user, version) {
    if (
        version !== generation ||
        auth.currentUser?.uid !== user.uid
    ) {
        throw new Error(
            "Your account changed. Reload the page."
        );
    }
}

function errorMessage(error) {
    const messages = {
        "nickname-taken":
            "This nickname is already taken. Choose another one.",

        "auth/invalid-credential":
            "Current password is incorrect.",

        "auth/wrong-password":
            "Current password is incorrect.",

        "auth/invalid-email":
            "Enter a valid email address.",

        "auth/email-already-in-use":
            "This email is already used by another account.",

        "auth/weak-password":
            "Choose a stronger password that meets the account password policy.",

        "auth/password-does-not-meet-requirements":
            "The new password does not meet the account password policy.",

        "auth/requires-recent-login":
            "Sign in again, then try saving your changes.",

        "auth/too-many-requests":
            "Too many attempts. Please try again later.",

        "auth/network-request-failed":
            "Connection failed. Check your internet.",

        "auth/operation-not-allowed":
            "This action is not available. Check your Firebase Authentication settings.",

        "permission-denied":
            "Access denied. Check your Firestore rules.",

        "unavailable":
            "Firebase is temporarily unavailable. Try again."
    };

    return messages[error.code] ||
        error.message ||
        "Could not save settings.";
}

/**
 * Saves settings and changes the unique nickname atomically.
 * Updates the nickname in an existing public profile as well.
 */
async function saveSettingsWithNickname(user, data, version) {
    const userRef = doc(db, "users", user.uid);
    const publicRef = doc(db, "publishedProfiles", user.uid);
    const nextNickname = data.nickname;
    const nextNicknameRef = doc(db, "nicknames", nextNickname);

    await runTransaction(db, async (transaction) => {
        checkAccount(user, version);

        const userSnapshot = await transaction.get(userRef);
        const nicknameSnapshot = await transaction.get(nextNicknameRef);
        const publicSnapshot = await transaction.get(publicRef);

        const previousNickname = userSnapshot.exists()
            ? userSnapshot.data().nickname || ""
            : "";

        let previousNicknameRef = null;
        let previousNicknameSnapshot = null;

        if (
            previousNickname
            && previousNickname !== nextNickname
            && !previousNickname.includes("/")
        ) {
            previousNicknameRef = doc(
                db,
                "nicknames",
                previousNickname
            );

            previousNicknameSnapshot = await transaction.get(
                previousNicknameRef
            );
        }

        if (
            nicknameSnapshot.exists()
            && nicknameSnapshot.data().uid !== user.uid
        ) {
            const error = new Error("This nickname is already taken.");
            error.code = "nickname-taken";
            throw error;
        }

        checkAccount(user, version);

        if (!nicknameSnapshot.exists()) {
            transaction.set(nextNicknameRef, {
                uid: user.uid
            });
        }

        transaction.set(userRef, data, { merge: true });

        if (publicSnapshot.exists()) {
            transaction.update(publicRef, {
                nickname: nextNickname,
                nicknameSearch: nextNickname,
                publishedAt: serverTimestamp()
            });
        }

        if (
            previousNicknameSnapshot?.exists()
            && previousNicknameSnapshot.data().uid === user.uid
        ) {
            transaction.delete(previousNicknameRef);
        }
    });
}

// load settings.
lockForm(true);
message("Loading your settings…");

onAuthStateChanged(
    auth,
    async (user) => {
        const version = ++generation;

        currentUser = user;
        loaded = false;

        lockForm(true);
        form.reset();
        clearPasswords();

        if (!user) {
            message("Sign in to view and edit your settings.");
            return;
        }

        message("Loading your settings…");

        try {
            const snapshot = await getDoc(
                doc(db, "users", user.uid)
            );

            checkAccount(user, version);

            const data = snapshot.exists()
                ? snapshot.data()
                : {};

            const fullName = text(
                data.name || user.displayName
            ).trim();

            const nameParts = fullName
                ? fullName.split(/\s+/)
                : [];

            firstName.value = typeof data.firstName === "string"
                ? data.firstName
                : nameParts[0] || "";

            lastName.value = typeof data.lastName === "string"
                ? data.lastName
                : nameParts.slice(1).join(" ");

            telephone.value = text(data.telephone);
            nickname.value = text(data.nickname);

            // Email from Authentication.
            email.value = user.email || "";

            chatNotifications.checked =
                data.notifications?.chatMessages === true;


            loaded = true;

            if (!saving) {
                lockForm(false);
            }

            message("Your settings are ready to edit.");
        } catch (error) {
            if (version === generation) {
                message(errorMessage(error), true);
            }
        }
    },
    (error) => {
        loaded = false;
        lockForm(true);
        message(errorMessage(error), true);
    }
);
const chatStatus = $("chat-notifications-status");

chatNotifications.addEventListener("change", async () => {
    if (!currentUser || !loaded) return;

    const user = currentUser;
    const version = generation;
    const enabled = chatNotifications.checked;

    chatNotifications.disabled = true;
    chatStatus.textContent = "Saving…";

    try {
       await setDoc(
    doc(db, "users", user.uid),
    {
        notifications: { chatMessages: enabled },
        updatedAt: serverTimestamp()
    },
    { merge: true }
);

        if (version !== generation) return;

        chatStatus.textContent = enabled
            ? "Chat notifications are on."
            : "Chat notifications are off.";
    } catch (error) {
        if (version !== generation) return;

        chatNotifications.checked = !enabled;
        chatStatus.textContent = errorMessage(error);
        console.error("Could not save chat notifications:", error);
    } finally {
        if (version === generation && loaded && !saving) {
            chatNotifications.disabled = false;
        }
    }
});
// save
form.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (!currentUser || !loaded || saving) {
        return;
    }

    const action = event.submitter?.value || "information";

    informationStatus.textContent = "";
status.textContent = "";

activeStatus = action === "password"
    ? status
    : informationStatus;

    const user = currentUser;
    const version = generation;

    const oldPassword = currentPassword.value;

    let nextEmail = "";
    let nextPassword = "";
    let changingEmail = false;
    let data = null;

    // Проверки только для изменения пароля.
    if (action === "password") {
        nextPassword = newPassword.value;

        if (!oldPassword) {
            message("Enter your current password.", true);
            return;
        }

        if (!nextPassword) {
            message("Enter your new password.", true);
            newPassword.focus();
            return;
        }

        if (nextPassword !== confirmPassword.value) {
            message("New passwords do not match.", true);
            confirmPassword.focus();
            return;
        }
    } else {

        const informationFields = [
            firstName,
            lastName,
            nickname,
            telephone,
            email
        ];

        for (const field of informationFields) {
            if (!field.reportValidity()) {
                return;
            }
        }

        nextEmail = email.value.trim();

        if (!nextEmail) {
            message("Enter your email address.", true);
            email.focus();
            return;
        }

        const fullName = [
            firstName.value.trim(),
            lastName.value.trim()
        ].filter(Boolean).join(" ");

        if (fullName.length > 80) {
            message(
                "First and last name together must be 80 characters or fewer.",
                true
            );

            firstName.focus();
            return;
        }

        changingEmail =
            nextEmail.toLowerCase() !==
            (user.email || "").toLowerCase();

        if (changingEmail && !oldPassword) {
            message(
                "Enter your current password below to change your email.",
                true
            );

            currentPassword.focus();
            return;
        }

            const nextNickname = nickname.value.trim().toLowerCase();

if (!/^[a-z0-9_]{3,20}$/.test(nextNickname)) {
    message(
        "Nickname must contain 3–20 English letters, numbers or underscores.",
        true
    );

    nickname.focus();
    return;
}

        data = {
            firstName: firstName.value.trim(),
            lastName: lastName.value.trim(),
            name: fullName,

            nickname: nextNickname,
            telephone: telephone.value.trim(),

            updatedAt: serverTimestamp()
        };
    }

    const needsPassword =
        action === "password" || changingEmail;

    if (
        needsPassword &&
        !user.providerData.some(
            (provider) => provider.providerId === "password"
        )
    ) {
        message(
            "This action requires email and password sign-in.",
            true
        );

        return;
    }

    saving = true;
    lockForm(true);

    message(
        action === "password"
            ? "Changing password…"
            : "Saving information…"
    );

    const completed = [];

    try {
        checkAccount(user, version);

        if (needsPassword) {
            const credential = EmailAuthProvider.credential(
                user.email,
                oldPassword
            );

            await reauthenticateWithCredential(
                user,
                credential
            );

            checkAccount(user, version);
        }

        // password
        if (action === "password") {
            await updatePassword(user, nextPassword);

            completed.push("Password changed.");

            checkAccount(user, version);
            clearPasswords();

            await signOut(auth);

            message(
                "Password changed. Sign in again with your new password. " +
                "Other unsaved changes were not saved."
            );

            return;
        }


        await saveSettingsWithNickname(user, data, version);

checkAccount(user, version);
nickname.value = data.nickname;

        completed.push("Personal information and nickname saved.");

        checkAccount(user, version);

                if (changingEmail) {
            await verifyBeforeUpdateEmail(
                user,
                nextEmail
            );

            completed.push(
                "Verification email sent to the new address. " +
                "Open its link to confirm the change."
            );

            checkAccount(user, version);

            email.value = user.email || "";
            currentPassword.value = "";
        }

        message(completed.join(" "));
    } catch (error) {
        if (version === generation) {
            message(
                [...completed, errorMessage(error)].join(" "),
                true
            );
        }
    } finally {
        saving = false;

        if (loaded && currentUser) {
            lockForm(false);
        }
    }
});
/**
 * Deletes the user's profiles and nickname reservations.
 */
async function deleteProfileData(user, version) {
    const reservations = await getDocs(
        query(
            collection(db, "nicknames"),
            where("uid", "==", user.uid)
        )
    );

    checkAccount(user, version);

    await runTransaction(db, async (transaction) => {
        checkAccount(user, version);

        const userRef = doc(db, "users", user.uid);
        const profile = await transaction.get(userRef);
        const nicknameRefs = new Map();

        reservations.forEach((reservation) => {
            nicknameRefs.set(
                reservation.ref.path,
                reservation.ref
            );
        });

        const savedNickname = profile.data()?.nickname;

        if (
            typeof savedNickname === "string"
            && savedNickname
            && !savedNickname.includes("/")
        ) {
            const reference = doc(
                db,
                "nicknames",
                savedNickname
            );

            nicknameRefs.set(reference.path, reference);
        }

        const ownedReservations = [];

        for (const reference of nicknameRefs.values()) {
            const snapshot = await transaction.get(reference);

            if (
                snapshot.exists()
                && snapshot.data().uid === user.uid
            ) {
                ownedReservations.push(reference);
            }
        }

        checkAccount(user, version);

        for (const reference of ownedReservations) {
            transaction.delete(reference);
        }

        transaction.delete(
            doc(db, "publishedProfiles", user.uid)
        );

        transaction.delete(userRef);
    });
}

/**
 * Confirms the password and permanently deletes the account.
 */
deleteAccountButton.addEventListener("click", async () => {
    if (!currentUser || !loaded || saving) {
        return;
    }

    const user = currentUser;
    const version = generation;
    const password = deleteAccountPassword.value;

    deleteAccountStatus.textContent = "";

    if (
        !user.email
        || !user.providerData.some(
            (provider) => provider.providerId === "password"
        )
    ) {
        deleteAccountStatus.textContent =
            "This deletion form requires email and password sign-in.";
        return;
    }

    if (!password) {
    deleteAccountStatus.textContent =
        "Enter your current password to delete your account.";

    deleteAccountPassword.focus({ preventScroll: true });
    return;
}

    const confirmed = window.confirm(
        "Permanently delete your account and profile? " +
        "Your nickname will become available to other users. " +
        "This cannot be undone."
    );

    if (!confirmed) {
        return;
    }

    saving = true;
    lockForm(true);

    let profileDeleted = false;

    deleteAccountStatus.textContent = "Deleting account…";

    try {
        const credential = EmailAuthProvider.credential(
            user.email,
            password
        );

        await reauthenticateWithCredential(user, credential);
        checkAccount(user, version);

        await deleteProfileData(user, version);
        profileDeleted = true;

        checkAccount(user, version);
        await deleteUser(user);

        window.location.replace("../index.html");
    } catch (error) {
        console.error("Account deletion failed:", error);

        if (version === generation) {
            deleteAccountStatus.textContent = profileDeleted
                ? "Your profile was deleted and your nickname released, " +
                  "but your account could not be deleted. " +
                  "Click Delete account to retry. " +
                  errorMessage(error)
                : "Deletion was not completed. " + errorMessage(error);
        }
    } finally {
        saving = false;

        if (loaded && currentUser) {
            lockForm(false);
        }
    }
});