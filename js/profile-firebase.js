import { app, auth } from "./firebase.js";

import {
    onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js";

import {
    getFirestore,
    doc,
    getDoc,
    runTransaction,
    serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js";

const db = getFirestore(app);

export function watchUser(callback, onError) {
    return onAuthStateChanged(auth, callback, onError);
}


// profile
export async function loadProfile(uid) {
    const snapshot = await getDoc(
        doc(db, "users", uid)
    );

    return snapshot.exists()
        ? snapshot.data()
        : null;
}


// draft and publish profile
export async function saveProfile(uid, data, publish) {
    if (
        !auth.currentUser ||
        auth.currentUser.uid !== uid
    ) {
        throw new Error(
            "Your account changed. Reload the page."
        );
    }

    const privateRef = doc(db, "users", uid);
    const publicRef = doc(db, "publishedProfiles", uid);

    await runTransaction(db, async (transaction) => {
        const snapshot = await transaction.get(privateRef);

        const settings = snapshot.exists()
            ? snapshot.data()
            : {};

        // Имя и никнейм берём из настроек.
        const name = typeof settings.name === "string"
            ? settings.name
            : "";

        const nickname = typeof settings.nickname === "string"
            ? settings.nickname
            : "";

        if (publish && !name.trim()) {
            throw new Error(
                "Enter and save your name in Settings before publishing."
            );
        }

        // Не перезаписываем имя и никнейм данными формы.
        const profileData = { ...data };

        delete profileData.name;
        delete profileData.nickname;

        transaction.set(
            privateRef,
            {
                ...profileData,
                updatedAt: serverTimestamp()
            },
            { merge: true }
        );

        if (publish) {
            transaction.set(
                publicRef,
                {
                    ...profileData,
                    name,
                    nickname,
                    uid,
                    nameSearch: name.trim().toLowerCase(),
                    nicknameSearch: nickname
                    .trim()
                    .replace(/^@+/, "")
                    .toLowerCase(),
                    publishedAt: serverTimestamp()
                }
            );
        }
    });
}