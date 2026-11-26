async function loadHeader() {
    const container = document.getElementById("header");

    if (!container) return;

    try {
        const response = await fetch(
    new URL("../components/header.html", import.meta.url)
);

        if (!response.ok) {
            throw new Error(`Header loading failed: ${response.status}`);
        }

        container.innerHTML = await response.text();
        setupAccountSearch(container);
        const projectRoot = new URL("../", import.meta.url);


container.querySelectorAll("[href], [src], [action]").forEach((element) => {
    for (const attribute of ["href", "src", "action"]) {
        const path = element.getAttribute(attribute);

        if (path?.startsWith("../")) {
            element.setAttribute(
                attribute,
                new URL(path.slice(3), projectRoot).href
            );
        }
    }
});
    } catch (error) {
        container.textContent = "Could not load navigation. Refresh the page.";
        console.error(error);
        return;
    }

    const loginButton = container.querySelector("#account-button");
    const registerButton = container.querySelector("#header-register-button");
    const profileButton = container.querySelector("#profile-button");
    const logoutButton = container.querySelector("#logout-button");
    const message = container.querySelector("#header-message");
    const headerAvatar = container.querySelector("#header-avatar");
const avatarPlaceholder = container.querySelector("#header-avatar-placeholder");

const notifications = container.querySelector("#header-notifications");
const notificationsButton = container.querySelector("#notifications-button");
const notificationsPanel = container.querySelector("#notifications-panel");
const notificationsList = container.querySelector("#notifications-list");
const notificationsCount = container.querySelector("#notifications-count");

notificationsButton.addEventListener("click", () => {
    const opening = notificationsPanel.hidden;
    notificationsPanel.hidden = !opening;
    notificationsButton.setAttribute("aria-expanded", String(opening));
});

    try {
        const [{ auth }, { onAuthStateChanged, signOut }, firestore] =
    await Promise.all([
        import("./firebase.js"),
        import("https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js"),
        import("https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js")
    ]);
let stopNotifications = () => {};

function watchChatNotifications(user) {
    const db = firestore.getFirestore(auth.app);
    const messageListeners = new Map();
    const incoming = new Map();
    let active = true;
let stopChats = null;
let generation = 0;

const profileRequests = new Map();
const sinceKey = `loopy:notifications-since:${user.uid}`;
function getSenderProfile(uid) {
    if (!profileRequests.has(uid)) {
        const request = firestore.getDoc(
            firestore.doc(db, "publishedProfiles", uid)
        )
            .then((snapshot) => {
                const profile = snapshot.data();
                return {
                    nickname: profile?.nickname || "User",
                    avatarUrl: profile?.avatar?.url || ""
                };
            })
            .catch((error) => {
                profileRequests.delete(uid);
                console.error("Could not load sender profile:", error);
                return { nickname: "User", avatarUrl: "" };
            });

        profileRequests.set(uid, request);
    }

    return profileRequests.get(uid);
}

function render(emptyText = "No new messages.") {
    notificationsList.replaceChildren();

    const latestByChat = new Map();

    for (const message of incoming.values()) {
        const readKey = `loopy:chat-read:${user.uid}:${message.chatId}`;
        const readTime = Number(sessionStorage.getItem(readKey) || 0);

        if (message.time <= readTime) continue;

        const previous = latestByChat.get(message.chatId);
        if (!previous || message.time > previous.time) {
            latestByChat.set(message.chatId, message);
        }
    }

    const cards = [...latestByChat.values()].sort((a, b) => b.time - a.time);

    notificationsCount.textContent = String(cards.length);
    notificationsCount.hidden = cards.length === 0;

    if (cards.length === 0) {
        const empty = document.createElement("p");
        empty.className = "notifications-empty";
        empty.textContent = emptyText;
        notificationsList.append(empty);
        return;
    }

    for (const message of cards) {
        const link = document.createElement("a");
        link.className = "chat-notification-card";

        const url = new URL("../pages/chat.html", import.meta.url);
        url.searchParams.set("chat", message.chatId);
        link.href = url.href;

        const icon = document.createElement("span");
        icon.className = "chat-notification-icon";
        icon.setAttribute("aria-hidden", "true");
        icon.textContent = "👤";

        const details = document.createElement("span");
        details.className = "chat-notification-details";

        const name = document.createElement("strong");
        name.textContent = "User";

        const preview = document.createElement("span");
        preview.className = "chat-notification-preview";
        preview.textContent = message.text;

        details.append(name, preview);
        link.append(icon, details);
        notificationsList.append(link);

        getSenderProfile(message.senderId).then(({ nickname, avatarUrl }) => {
    if (!link.isConnected) return;

    name.textContent = nickname;
    if (!avatarUrl) return;

    const photo = document.createElement("img");
    photo.alt = "";
    photo.onload = () => icon.replaceChildren(photo);
    photo.src = avatarUrl;
});
    }
}

    function stopChatListeners() {
        generation++;
        if (stopChats) stopChats();
        stopChats = null;

        for (const stop of messageListeners.values()) stop();
        messageListeners.clear();
        incoming.clear();
    }

    function showError(error) {
        if (!active) return;
        console.error("Could not load chat notifications:", error);
        stopChatListeners();
        render("Could not load notifications.");
    }

    function startChatListeners() {
        const version = generation;
        if (!sessionStorage.getItem(sinceKey)) {
    sessionStorage.setItem(sinceKey, String(Date.now()));
}
const since = firestore.Timestamp.fromMillis(
    Number(sessionStorage.getItem(sinceKey))
);
const chatsQuery = firestore.query(
    firestore.collection(db, "chats"),
    firestore.where("members", "array-contains", user.uid)
);
        stopChats = firestore.onSnapshot(chatsQuery, (chats) => {
            if (!active || version !== generation) return;

            for (const change of chats.docChanges()) {
                const chatId = change.doc.id;

                if (change.type === "removed") {
                    messageListeners.get(chatId)?.();
                    messageListeners.delete(chatId);

                    for (const [key, message] of incoming) {
                        if (message.chatId === chatId) incoming.delete(key);
                    }
                    render();
                    continue;
                }

                if (messageListeners.has(chatId)) continue;

                const messagesQuery = firestore.query(
                    firestore.collection(db, "chats", chatId, "messages"),
                    firestore.where("createdAt", ">", since)
                );

                const stop = firestore.onSnapshot(messagesQuery, (snapshot) => {
                    if (!active || version !== generation) return;

                    for (const change of snapshot.docChanges()) {
                        const key = change.doc.ref.path;
                        const data = change.doc.data();

                        if (change.type === "removed") {
                            incoming.delete(key);
                        } else if (data.senderId !== user.uid && data.text) {
                            incoming.set(key, {
                                chatId,
                                senderId: data.senderId,
                                text: data.text,
                                time: data.createdAt?.toMillis() ?? 0
                            });
                        }
                    }
                    render();
                }, (error) => {
                    if (version === generation) showError(error);
                });

                messageListeners.set(chatId, stop);
            }
        }, (error) => {
            if (version === generation) showError(error);
        });
    }

    render();

function onChatRead() {
    if (active && stopChats) render();
}

window.addEventListener("loopy:chat-read", onChatRead);

    const stopSettings = firestore.onSnapshot(
        firestore.doc(db, "users", user.uid),
        (snapshot) => {
            if (!active) return;

            if (snapshot.data()?.notifications?.chatMessages === true) {
                if (!stopChats) {
                    render();
                    startChatListeners();
                }
            } else {
                stopChatListeners();
                sessionStorage.removeItem(sinceKey);
                render("Chat notifications are turned off.");
            }
        },
        showError
    );

    return () => {
        window.removeEventListener("loopy:chat-read", onChatRead);
        active = false;
        stopSettings();
        stopChatListeners();
        render();
    };
}

        onAuthStateChanged(
            auth,
            async (user) => {
                const loggedIn = Boolean(user);
                stopNotifications();
stopNotifications = user ? watchChatNotifications(user) : () => {};

                loginButton.hidden = loggedIn;
                registerButton.hidden = loggedIn;
                profileButton.hidden = !loggedIn;
                logoutButton.hidden = !loggedIn;
                notifications.hidden = !loggedIn;
notificationsPanel.hidden = true;
notificationsButton.setAttribute("aria-expanded", "false");

                profileButton.title = user?.email || "My profile";

                function showPlaceholder() {
    headerAvatar.hidden = true;
    headerAvatar.style.display = "none";
    avatarPlaceholder.style.display = "";
}

headerAvatar.onload = null;
headerAvatar.onerror = null;
headerAvatar.removeAttribute("src");
showPlaceholder();

if (!user) return;

try {
    const db = firestore.getFirestore(auth.app);
    const snapshot = await firestore.getDoc(
        firestore.doc(db, "users", user.uid)
    );

    if (auth.currentUser?.uid !== user.uid) return;

    const savedURL = snapshot.data()?.avatar?.url;
    const photoURL = savedURL || user.photoURL || "";

    if (!/^(https:\/\/|data:image\/(?:jpeg|png|webp|gif);base64,)/i.test(photoURL)) {
        return;
    }

    headerAvatar.onload = () => {
        if (auth.currentUser?.uid !== user.uid) return;
        headerAvatar.hidden = false;
        headerAvatar.style.display = "block";
        avatarPlaceholder.style.display = "none";
    };

    headerAvatar.onerror = showPlaceholder;
    headerAvatar.src = photoURL;
} catch (error) {
    console.error("Could not load profile avatar:", error);
}
            },
            () => {
                message.textContent =
                    "Could not check your account. Refresh the page.";
                message.hidden = false;
            }
        );

        logoutButton.addEventListener("click", async () => {
            logoutButton.disabled = true;
            message.hidden = true;

            try {
    await signOut(auth);
    window.location.replace(
        new URL("../pages/see-you-soon.html", import.meta.url).href
);
            } catch (error) {
                message.textContent = "Could not log out. Try again.";
                message.hidden = false;
                console.error(error.code);
            } finally {
                logoutButton.disabled = false;
            }
        });
    } catch (error) {
        message.textContent =
            "Account services are unavailable. Refresh the page.";
        message.hidden = false;
        console.error(error);
    }
}
function setupAccountSearch(container) {
    const form = container.querySelector(".search-form");
    const input = container.querySelector("#account-search");
    const results = container.querySelector("#account-search-results");

    let timer;
    let searchVersion = 0;
    let firebasePromise;

    function getSearchApi() {
        if (!firebasePromise) {
            firebasePromise = Promise.all([
                import("./firebase.js"),
                import(
                    "https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js"
                )
            ]).catch((error) => {
                firebasePromise = null;
                throw error;
            });
        }

        return firebasePromise;
    }

    function showMessage(text) {
        const paragraph = document.createElement("p");
        paragraph.textContent = text;

        results.replaceChildren(paragraph);
        results.hidden = false;
    }

    function closeResults() {
        clearTimeout(timer);
        searchVersion += 1;
        results.hidden = true;
    }

async function searchPeople(version) {
    const text = input.value
        .trim()
        .replace(/^@+/, "")
        .toLowerCase();

    if (text.length < 1) {
        results.hidden = true;
        return;
    }

    showMessage("Searching…");

    try {
        const [{ auth }, firestore] = await getSearchApi();

        if (version !== searchVersion) return;

        const db = firestore.getFirestore(auth.app);

        const profilesRef = firestore.collection(
            db,
            "publishedProfiles"
        );

        function prefixQuery(field) {
            return firestore.query(
                profilesRef,
                firestore.orderBy(field),
                firestore.startAt(text),
                firestore.endAt(text + "\uf8ff"),
                firestore.limit(5)
            );
        }


        const [nameSnapshot, nicknameSnapshot] =
            await Promise.all([
                firestore.getDocs(prefixQuery("nameSearch")),
                firestore.getDocs(prefixQuery("nicknameSearch"))
            ]);

        if (version !== searchVersion) return;


        const uniqueProfiles = new Map();

        for (const snapshot of [nameSnapshot, nicknameSnapshot]) {
            snapshot.forEach((profileDocument) => {
                uniqueProfiles.set(
                    profileDocument.id,
                    profileDocument
                );
            });
        }

        const profiles = [...uniqueProfiles.values()].map((snapshot) => ({
    ...snapshot.data(),
    uid: snapshot.id,
    published: true
}));

if (auth.currentUser) {
    const nicknameQuery = firestore.query(
        firestore.collection(db, "nicknames"),
        firestore.orderBy(firestore.documentId()),
        firestore.startAt(text),
        firestore.endAt(text + "\uf8ff"),
        firestore.limit(5)
    );

    const matches = await firestore.getDocs(nicknameQuery);
    if (version !== searchVersion) return;

    for (const match of matches.docs) {
        const uid = match.data().uid;
        if (!uid || uniqueProfiles.has(uid)) continue;


        const snapshot = await firestore.getDoc(
            firestore.doc(db, "publishedProfiles", uid)
        );
        if (version !== searchVersion) return;

        profiles.push({
            ...snapshot.data(),
            uid,
            nickname: match.id,
            published: snapshot.exists()
        });
    }
}

        results.replaceChildren();

        if (profiles.length === 0) {
            showMessage("No profiles found.");
            return;
        }


profiles.forEach((profile) => {
    const link = document.createElement("a");
link.className = "account-search-result";

const url = new URL("../pages/public-profile.html", import.meta.url);
url.searchParams.set("uid", profile.uid);
if (profile.nickname) {
    url.searchParams.set("nickname", profile.nickname);
}
link.href = url.href;

            const avatar = document.createElement("span");
            avatar.className = "search-avatar";
            avatar.textContent = "👤";

            const photoURL = profile.avatar?.url;

            if (
                typeof photoURL === "string" &&
                (
                    photoURL.startsWith("https://") ||
                    photoURL.startsWith("data:image/jpeg;base64,")
                )
            ) {
                const image = document.createElement("img");
                image.alt = "";

                image.addEventListener("error", () => {
                    avatar.textContent = "👤";
                });

                image.src = photoURL;
                avatar.replaceChildren(image);
            }

            const information = document.createElement("span");

            const name = document.createElement("strong");
name.textContent = profile.name || profile.nickname || "User";
            const nickname = typeof profile.nickname === "string"
                ? profile.nickname.trim().replace(/^@+/, "")
                : "";

            const details = document.createElement("small");

            details.textContent = [
                nickname ? `@${nickname}` : "",
                profile.service,
                profile.location
            ].filter(Boolean).join(" · ");

            information.append(name, details);
            link.append(avatar, information);
            results.append(link);
        });

        results.hidden = false;
    } catch (error) {
        if (version !== searchVersion) return;

        console.error("Profile search failed:", error);
        showMessage("Could not search profiles. Try again.");
    }
}
    input.addEventListener("input", () => {
        clearTimeout(timer);
        const version = ++searchVersion;

        results.hidden = true;

        if (input.value.trim().length < 1) return;

        timer = setTimeout(() => {
            searchPeople(version);
        }, 350);
    });

    form.addEventListener("submit", (event) => {
        event.preventDefault();
        clearTimeout(timer);

        searchPeople(++searchVersion);
    });

    form.addEventListener("keydown", (event) => {
        if (event.key === "Escape") {
            closeResults();
        }
    });

    document.addEventListener("click", (event) => {
        if (!form.contains(event.target)) {
            closeResults();
        }
    });

    form.addEventListener("focusout", () => {
        setTimeout(() => {
            if (!form.contains(document.activeElement)) {
                closeResults();
            }
        }, 0);
    });
}
loadHeader();