import { app, auth } from "./firebase.js";

import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js";

import {
    getFirestore, collection, doc, getDoc, getDocFromServer, getDocs,
    setDoc, addDoc, query, where, orderBy, limit, limitToLast, onSnapshot,
    updateDoc, deleteDoc, writeBatch, getDocsFromServer, serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js";

const db = getFirestore(app);

const status = document.getElementById("chat-status");
const chatApp = document.getElementById("chat-app");
const newChatForm = document.getElementById("new-chat-form");
const recipientInput = document.getElementById("recipient-uid");
const conversationList = document.getElementById("conversation-list");
const noConversations = document.getElementById("no-conversations");
const conversationTitle = document.getElementById("conversation-title");
const conversationSubtitle = document.getElementById("conversation-subtitle");
const messageList = document.getElementById("message-list");
const messageForm = document.getElementById("message-form");
const messageInput = document.getElementById("message-input");
const sendButton = document.getElementById("send-button");
const myUid = document.getElementById("my-uid");

let currentUser = null;
let activeConversationId = null;
let conversations = [];
let stopConversations = null;
let stopMessages = null;
let sending = false;
let opening = false;
let sessionVersion = 0;

// Remove conversations that have stayed empty for seven days.
const EMPTY_CHAT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const emptyChatCleanupInProgress = new Set();
const nicknameCache = new Map();
const NICKNAME_CACHE_TTL_MS = 5 * 60 * 1000;

function showStatus(text = "", error = false) {
    status.textContent = text;
    status.dataset.error = String(error);
}

function showError(error) {
    console.error(error);

    const errors = {
        "permission-denied":
            "Access denied. Check Firestore rules and the recipient nickname.",
        "unavailable":
            "Connection unavailable. Check your internet.",
        "failed-precondition":
            "Firestore setup is incomplete. Check the browser console."
    };

    showStatus(
        errors[error.code] || "Something went wrong. Please try again.",
        true
    );
}

async function cleanupExpiredEmptyChat(conversation, version) {
    const chatId = conversation.id;

    if (
        !currentUser ||
        !chatId ||
        conversation.deleting === true ||
        emptyChatCleanupInProgress.has(chatId)
    ) {
        return;
    }

    const createdAt = conversation.createdAt?.toDate?.();

    if (
        !createdAt ||
        Date.now() - createdAt.getTime() < EMPTY_CHAT_RETENTION_MS
    ) {
        return;
    }

    emptyChatCleanupInProgress.add(chatId);

    const chatRef = doc(db, "chats", chatId);
    const messagesRef = collection(db, "chats", chatId, "messages");

    try {
        // Read the latest server copy so stale cached conversations are not removed.
        const latestChat = await getDocFromServer(chatRef);

        if (version !== sessionVersion || !currentUser || !latestChat.exists()) return;

        const latestData = latestChat.data();
        const latestCreatedAt = latestData.createdAt?.toDate?.();

        if (
            latestData.deleting === true ||
            !latestCreatedAt ||
            Date.now() - latestCreatedAt.getTime() < EMPTY_CHAT_RETENTION_MS
        ) {
            return;
        }

        const existingMessages = await getDocsFromServer(
            query(messagesRef, limit(1))
        );

        if (version !== sessionVersion || !currentUser || !existingMessages.empty) return;

        // Lock the conversation first; Firestore rules should reject new messages
        // while `deleting` is true.
        await updateDoc(chatRef, { deleting: true });

        if (version !== sessionVersion || !currentUser) return;

        // Check again to protect a message sent at the same time as cleanup.
        const messagesAfterLock = await getDocsFromServer(
            query(messagesRef, limit(1))
        );

        if (!messagesAfterLock.empty) {
            // Restore the chat if a message won the race with the cleanup lock.
            await updateDoc(chatRef, { deleting: false });
            return;
        }

        await deleteDoc(chatRef);

        if (version === sessionVersion && activeConversationId === chatId) {
            closeDeletedConversation();
            showStatus("An old empty conversation was deleted.");
        }
    } catch (error) {
        // Cleanup should not prevent the chat page from loading.
        console.warn("Could not clean up an expired empty chat:", error);
    } finally {
        emptyChatCleanupInProgress.delete(chatId);
    }
}

function resetChat() {
    stopConversations?.();
    stopMessages?.();

    stopConversations = null;
    stopMessages = null;
    activeConversationId = null;
    conversations = [];

    conversationList.replaceChildren();
    messageList.replaceChildren();

    conversationTitle.textContent = "Choose a conversation";
    conversationSubtitle.textContent =
        "Or start a new one using a user's nickname.";

    messageInput.value = "";
    messageInput.disabled = true;
    sendButton.disabled = true;

    noConversations.hidden = false;
}
async function getChatNickname(uid) {
    if (!uid) return "User";

    const cached = nicknameCache.get(uid);
    if (cached && Date.now() - cached.time < NICKNAME_CACHE_TTL_MS) {
        return cached.name;
    }

    try {
        const profile = await getDoc(doc(db, "publishedProfiles", uid));
        const nickname = profile.data()?.nickname?.trim() || "User";
        nicknameCache.set(uid, { name: nickname, time: Date.now() });
        return nickname;
    } catch (error) {
        console.error("Could not load nickname:", error);
        return "User";
    }
}

function renderConversations() {
    const items = document.createDocumentFragment();
    noConversations.hidden = conversations.length > 0;

    for (const conversation of conversations) {
        const otherUid = conversation.members.find(
            (uid) => uid !== currentUser.uid
        );

        const item = document.createElement("li");
        const button = document.createElement("button");

        button.type = "button";
        button.textContent = "Loading…";

        const nicknameVersion = sessionVersion;

        getChatNickname(otherUid).then((nickname) => {
            if (nicknameVersion === sessionVersion && button.isConnected) {
                button.textContent = nickname;
            }
        });
        button.setAttribute(
            "aria-pressed",
            String(conversation.id === activeConversationId)
        );

        button.addEventListener("click", () => {
            openConversation(conversation.id, otherUid);
        });

        item.appendChild(button);
        items.appendChild(item);
    }

    conversationList.replaceChildren(items);
}

function renderMessages(snapshot) {
    const nearBottom =
        messageList.scrollHeight -
        messageList.scrollTop -
        messageList.clientHeight < 100;

    const firstRender = messageList.childElementCount === 0;

    const messages = document.createDocumentFragment();

    for (const messageDoc of snapshot.docs) {
        const message = messageDoc.data();

        const bubble = document.createElement("article");
        bubble.className = "chat-bubble";

        if (message.senderId === currentUser.uid) {
            bubble.classList.add("chat-bubble--mine");
        }

        const text = document.createElement("p");

        // textContent prevents message text from becoming executable HTML.
        text.textContent = message.text;

        const time = document.createElement("time");
        const date = message.createdAt?.toDate();

        if (date) {
            time.dateTime = date.toISOString();
            time.textContent = date.toLocaleString("en-GB", {
                day: "2-digit",
                month: "short",
                hour: "2-digit",
                minute: "2-digit"
            });
        } else {
            time.textContent = "Sending…";
        }

        bubble.append(text, time);
        messages.appendChild(bubble);
    }

    messageList.replaceChildren(messages);

    if (nearBottom || firstRender) {
        messageList.scrollTop = messageList.scrollHeight;
    }
}

function openConversation(id, otherUid) {
    if (!currentUser || deletingChat) return;

    stopMessages?.();

    activeConversationId = id;
    watchSelectedChat();
    conversationTitle.textContent = "Loading…";
    conversationSubtitle.textContent = "";

    const titleVersion = sessionVersion;

    getChatNickname(otherUid).then((nickname) => {
        if (
            titleVersion === sessionVersion &&
            activeConversationId === id
        ) {
            conversationTitle.textContent = nickname;
        }
    });

    messageList.replaceChildren();

    messageInput.disabled = false;
    sendButton.disabled = sending;
    showStatus();

    renderConversations();

    const version = sessionVersion;

    const messagesQuery = query(
        collection(db, "chats", id, "messages"),
        orderBy("createdAt", "asc"),
        limitToLast(100)
    );

    stopMessages = onSnapshot(
        messagesQuery,
        { includeMetadataChanges: true },
        (snapshot) => {
            if (version !== sessionVersion || activeConversationId !== id) {
                return;
            }

            renderMessages(snapshot);
            const readKey = `loopy:chat-read:${currentUser.uid}:${id}`;
let latestRead = Number(sessionStorage.getItem(readKey) || 0);

for (const messageDoc of snapshot.docs) {
    const message = messageDoc.data();

    if (message.senderId !== currentUser.uid && message.createdAt) {
        latestRead = Math.max(latestRead, message.createdAt.toMillis());
    }
}

sessionStorage.setItem(readKey, String(latestRead));
window.dispatchEvent(new Event("loopy:chat-read"));
        },
        (error) => {
            if (version !== sessionVersion || activeConversationId !== id) {
                return;
            }

            messageInput.disabled = true;
            sendButton.disabled = true;
            showError(error);
        }
    );
}

/**
 * Opens a conversation with an author selected on the FAQ page.
 */
async function openAuthorChat(user, version) {
    const recipient = new URLSearchParams(
        window.location.search
    ).get("recipient");

    const authorUids = [
    "uuceP3zepbeon0J0eNJsoDooJLc2",
    "OkREjKEHqgRq61hhBoZzEQfF3Iw1",
    "r5LlUQZOLeXzOOYfc6CyA9YeurJ3"
];

    const nickname = new URLSearchParams(window.location.search).get("nickname");
const fromProfile = nickname !== null;

if (!recipient) return;
if (!fromProfile && !authorUids.includes(recipient)) return;

    if (recipient === user.uid) {
        showStatus("You cannot start a chat with yourself.", true);
        return;
    }

    opening = true;

    try {
        if (fromProfile) {
    if (!/^[a-z0-9_]{3,20}$/.test(nickname)) {
        showStatus("Invalid profile nickname.", true);
        return;
    }

    const reservation = await getDoc(doc(db, "nicknames", nickname));

    if (version !== sessionVersion) return;

    if (!reservation.exists() || reservation.data().uid !== recipient) {
        showStatus("This profile link is no longer valid.", true);
        return;
    }

    nicknameCache.set(recipient, {
        name: nickname,
        time: Date.now()
    });
}
        const members = [user.uid, recipient].sort();

        const chatId = members
            .map((uid) => encodeURIComponent(uid))
            .join("|");

        const chatRef = doc(db, "chats", chatId);
        const snapshot = await getDoc(chatRef);

        if (version !== sessionVersion) {
            return;
        }

        if (!snapshot.exists()) {
            await setDoc(chatRef, {
                members,
                createdAt: serverTimestamp()
            });
        }

        if (version !== sessionVersion) {
            return;
        }

        openConversation(chatId, recipient);
    } catch (error) {
        if (version === sessionVersion) {
            showError(error);
        }
    } finally {
        if (version === sessionVersion) {
            opening = false;
        }
    }
}

onAuthStateChanged(auth, (user) => {
    sessionVersion++;
    resetChat();
    currentUser = user;
    watchSelectedChat();

    if (!user) {
        chatApp.hidden = true;

        showStatus("Log in to use chat.");

        const loginLink = document.createElement("a");
        loginLink.href = "login.html";
        loginLink.textContent = " Log in";

        status.appendChild(loginLink);
        return;
    }

    chatApp.hidden = false;
    myUid.textContent = "Loading…";

    getDoc(doc(db, "users", user.uid))
        .then((snapshot) => {
            if (auth.currentUser?.uid !== user.uid) return;

            myUid.textContent =
                snapshot.data()?.nickname || "Set a nickname in Settings";
        })
        .catch((error) => {
            if (auth.currentUser?.uid !== user.uid) return;

            myUid.textContent = "Could not load nickname";
            console.error(error);
        });
    showStatus();

    const version = sessionVersion;

void openAuthorChat(user, version);

const chatsQuery = query(
        collection(db, "chats"),
        where("members", "array-contains", user.uid)
    );

    stopConversations = onSnapshot(
        chatsQuery,
        (snapshot) => {
            if (version !== sessionVersion) return;

            conversations = snapshot.docs.map((chatDoc) => ({
                ...chatDoc.data(),
                id: chatDoc.id
            }));

            conversations.sort((a, b) => {
                const first = a.createdAt?.toMillis() || 0;
                const second = b.createdAt?.toMillis() || 0;

                return second - first;
            });

            renderConversations();
            const url = new URL(window.location.href);
const requestedChatId = url.searchParams.get("chat");
const requestedChat = conversations.find(
    (conversation) => conversation.id === requestedChatId
);

if (requestedChat) {
    const otherUid = requestedChat.members.find((uid) => uid !== user.uid);

    url.searchParams.delete("chat");
    window.history.replaceState(null, "", url.href);

    openConversation(requestedChat.id, otherUid);
}

            // Cleanup runs when a signed-in user visits the chats page.
            for (const conversation of conversations) {
                void cleanupExpiredEmptyChat(conversation, version);
            }
        },
        (error) => {
            if (version === sessionVersion) {
                showError(error);
            }
        }
    );
});

// Recheck old empty chats once per hour while this page remains open.
setInterval(() => {
    if (!currentUser) return;

    const version = sessionVersion;

    for (const conversation of conversations) {
        void cleanupExpiredEmptyChat(conversation, version);
    }
}, 60 * 60 * 1000);

newChatForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (!currentUser || opening || deletingChat) return;

    const nickname = recipientInput.value.trim().toLowerCase();

    if (!nickname || nickname.length > 30) {
        showStatus("Enter a nickname, up to 30 characters.", true);
        return;
    }

    const version = sessionVersion;
    const ownUid = currentUser.uid;
    const button = newChatForm.querySelector("button");

    opening = true;
    button.disabled = true;
    showStatus("Searching for the user…");

    try {
        const usersQuery = query(
            collection(db, "publishedProfiles"),
            where("nickname", "==", nickname),
            limit(2)
        );

        const result = await getDocs(usersQuery);

        if (version !== sessionVersion) return;

        if (result.empty) {
            showStatus(
                "User not found. Check the nickname. " +
                "The user must publish their profile first.",
                true
            );
            return;
        }

        if (result.size > 1) {
            showStatus(
                "Several users have this nickname. " +
                "They need different nicknames to use this search.",
                true
            );
            return;
        }

        const profile = result.docs[0];
        const otherUid = profile.id;

        if (otherUid === ownUid) {
            showStatus("You cannot start a chat with yourself.", true);
            return;
        }

        const members = [ownUid, otherUid].sort();

        const chatId = members
            .map((uid) => encodeURIComponent(uid))
            .join("|");

        const chatRef = doc(db, "chats", chatId);
        const existing = await getDoc(chatRef);

        if (version !== sessionVersion) return;

        if (existing.exists() && existing.data().deleting === true) {
            openConversation(chatId, otherUid);
            return;
        }

        if (!existing.exists()) {
            await setDoc(chatRef, {
                members,
                createdAt: serverTimestamp()
            });
        }

        if (version !== sessionVersion) return;

        openConversation(chatId, otherUid);

        newChatForm.reset();
    } catch (error) {
        if (version === sessionVersion) {
            showError(error);
        }
    } finally {
        opening = false;
        button.disabled = false;
    }
});

messageForm.addEventListener("submit", async (event) => {
    event.preventDefault();

    const text = messageInput.value.trim();

    if (
        !currentUser ||
        !activeConversationId ||
        !text ||
        sending ||
        deletingChat ||
        activeChatLocked
    ) {
        return;
    }

    if (text.length > 2000) {
        showStatus("Messages can contain up to 2000 characters.", true);
        return;
    }

    const version = sessionVersion;
    const chatId = activeConversationId;
    const senderId = currentUser.uid;
    const originalValue = messageInput.value;

    sending = true;
    sendButton.disabled = true;
    showStatus();

    try {
        await addDoc(
            collection(db, "chats", chatId, "messages"),
            {
                senderId,
                text,
                createdAt: serverTimestamp()
            }
        );

        if (
            version === sessionVersion &&
            activeConversationId === chatId &&
            messageInput.value === originalValue
        ) {
            messageInput.value = "";
        }
    } catch (error) {
        if (version === sessionVersion) {
            showError(error);
        }
    } finally {
        sending = false;

        sendButton.disabled =
            !currentUser ||
            !activeConversationId ||
            messageInput.disabled;
    }
});

messageInput.addEventListener("keydown", (event) => {
    if (
        event.key === "Enter" &&
        !event.shiftKey &&
        !event.isComposing
    ) {
        event.preventDefault();

        if (!sendButton.disabled) {
            messageForm.requestSubmit();
        }
    }
});

const deleteChatButton =
    document.getElementById("delete-chat-button");

let deletingChat = false;
let stopActiveChat = null;
let watchedChatId = null;
let activeChatLocked = false;

function closeDeletedConversation() {
    stopMessages?.();
    stopMessages = null;

    activeConversationId = null;
    watchSelectedChat();
    messageList.replaceChildren();

    messageInput.value = "";
    messageInput.disabled = true;
    sendButton.disabled = true;

    conversationTitle.textContent = "Choose a conversation";
    conversationSubtitle.textContent =
        "Or start a new one using a nickname.";

    deleteChatButton.hidden = true;
    renderConversations();
}

function updateDeleteButton() {
    deleteChatButton.hidden =
        !currentUser || !activeConversationId;

    deleteChatButton.disabled = deletingChat;
    deleteChatButton.textContent = deletingChat
        ? "Deleting…"
        : activeChatLocked
            ? "Retry deletion"
            : "Delete chat";

    if (activeChatLocked) {
        messageInput.disabled = true;
        sendButton.disabled = true;
    }
}

function watchSelectedChat() {
    const nextId = currentUser ? activeConversationId : null;

    if (nextId === watchedChatId) {
        updateDeleteButton();
        return;
    }

    stopActiveChat?.();
    stopActiveChat = null;
    watchedChatId = nextId;
    activeChatLocked = false;

    updateDeleteButton();

    if (!nextId) return;

    const version = sessionVersion;

    stopActiveChat = onSnapshot(
        doc(db, "chats", nextId),
        (snapshot) => {
            if (
                version !== sessionVersion ||
                activeConversationId !== nextId
            ) {
                return;
            }

            // Wait for confirmation from the server.
            if (!snapshot.exists()) {
                if (snapshot.metadata.fromCache) return;

                closeDeletedConversation();
                showStatus("This conversation was deleted.");
                return;
            }

            activeChatLocked =
                snapshot.data().deleting === true;

            if (activeChatLocked) {
                stopMessages?.();
                stopMessages = null;
                messageList.replaceChildren();

                showStatus(
                    "This conversation is being deleted. " +
                    "If deletion was interrupted, click Retry deletion."
                );
            }

            updateDeleteButton();
        },
        (error) => {
            if (version === sessionVersion && activeConversationId === nextId) {
                showError(error);
            }
        }
    );
}

deleteChatButton.addEventListener("click", async () => {
    if (
        !currentUser ||
        !activeConversationId ||
        deletingChat ||
        sending
    ) {
        return;
    }

    const confirmed = window.confirm(
        "Delete this conversation and all messages for both users? " +
        "This cannot be undone."
    );

    if (!confirmed) return;

    const chatId = activeConversationId;
    const version = sessionVersion;
    const chatRef = doc(db, "chats", chatId);

    deletingChat = true;
    updateDeleteButton();

    try {
        // Firestore rules block new messages after this update.
        await updateDoc(chatRef, {
            deleting: true
        });

        if (version !== sessionVersion) return;

        activeChatLocked = true;
        messageInput.disabled = true;
        sendButton.disabled = true;

        stopMessages?.();
        stopMessages = null;

        showStatus("Deleting conversation…");

        // Delete every message, not just the 100 displayed.
        while (true) {
            if (version !== sessionVersion) {
                throw new Error("Account changed during deletion.");
            }

            const messages = await getDocsFromServer(
                query(
                    collection(db, "chats", chatId, "messages"),
                    limit(100)
                )
            );

            if (messages.empty) break;

            if (version !== sessionVersion) {
                throw new Error("Account changed during deletion.");
            }

            const batch = writeBatch(db);

            messages.forEach((message) => {
                batch.delete(message.ref);
            });

            await batch.commit();
        }

        if (version !== sessionVersion) return;

        // Remove the conversation only after its messages are gone.
        await deleteDoc(chatRef);

        if (version !== sessionVersion) return;

        if (activeConversationId === chatId) {
            closeDeletedConversation();
        }

        showStatus("Conversation deleted for both users.");
    } catch (error) {
        if (version === sessionVersion) {
            console.error(error);

            showStatus(
                "Deletion was not completed. Check your connection " +
                "and Firestore rules, then click Retry deletion.",
                true
            );
        }
    } finally {
        deletingChat = false;
        updateDeleteButton();
    }
});