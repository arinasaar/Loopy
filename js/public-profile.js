import { app, auth } from "./firebase.js";

import {
    onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js";

import {
    getFirestore,
    collection,
    doc,
    getDoc,
    onSnapshot,
    writeBatch,
    setDoc,
    addDoc,
    serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js";

const db = getFirestore(app);
const $ = (id) => document.getElementById(id);
const uid = new URLSearchParams(window.location.search).get("uid");

const status = $("profile-status");
const content = $("profile-content");
const sendMessageButton = $("send-message-button") ||
    document.querySelector(".register-button");
const messageInput = $("booking-message");
let messageStatus = $("message-status");

if (!messageStatus && sendMessageButton) {
    messageStatus = document.createElement("p");
    messageStatus.id = "message-status";
    messageStatus.className = "hint";
    messageStatus.setAttribute("role", "status");
    messageStatus.setAttribute("aria-live", "polite");
    sendMessageButton.insertAdjacentElement("afterend", messageStatus);
}

if (sendMessageButton) {
    sendMessageButton.textContent = "Send message";
}

let availability = new Set();
let bookedSlots = new Set();
let bookedSlotsLoaded = false;
let profileTimezone = "UTC";
let week;
let selectedSlot = null;
let sendingMessage = false;

const firstHour = 9;
const lastHour = 19;
const EMPTY_CHAT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

function text(value) {
    return typeof value === "string" ? value : "";
}

function validImage(url) {
    return typeof url === "string" && (
        url.startsWith("https://") ||
        /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(url)
    );
}

function validTimezone(value) {
    if (typeof value !== "string") return "UTC";

    try {
        new Intl.DateTimeFormat("en", { timeZone: value }).format();
        return value;
    } catch {
        return "UTC";
    }
}

function currentProfileTime() {
    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: profileTimezone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23"
    }).formatToParts(new Date());

    const values = Object.fromEntries(
        parts.map(({ type, value }) => [type, value])
    );

    return `${values.year}-${values.month}-${values.day}` +
        `T${values.hour}:${values.minute}:${values.second}`;
}

function mondayOf(date) {
    const result = new Date(date);
    result.setUTCDate(result.getUTCDate() - (result.getUTCDay() + 6) % 7);
    return result;
}

function dateKey(date) {
    return date.toISOString().slice(0, 10);
}

function formatDate(date) {
    return date.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        timeZone: "UTC"
    });
}

function renderCalendar() {
    const calendar = $("public-calendar");
    calendar.replaceChildren();

    const now = currentProfileTime();
    const currentMonday = mondayOf(
        new Date(`${now.slice(0, 10)}T00:00:00Z`)
    );
    const dates = Array.from({ length: 7 }, (_, index) => {
        const date = new Date(week);
        date.setUTCDate(date.getUTCDate() + index);
        return date;
    });

    $("week-label").textContent =
        `${formatDate(dates[0])} – ${formatDate(dates[6])} ` +
        dates[6].getUTCFullYear();
    $("previous-week").disabled = week.getTime() <= currentMonday.getTime();
    $("calendar-timezone").textContent = `Times shown in ${profileTimezone}`;

    calendar.append(document.createElement("span"));

    dates.forEach((date) => {
        const heading = document.createElement("div");
        heading.className = "calendar-day";
        heading.append(document.createTextNode(
            date.toLocaleDateString("en-GB", {
                weekday: "short",
                timeZone: "UTC"
            })
        ));

        const number = document.createElement("strong");
        number.textContent = date.getUTCDate();
        heading.append(number);
        calendar.append(heading);
    });

    let availableCount = 0;

    for (let hour = firstHour; hour < lastHour; hour++) {
        const time = `${String(hour).padStart(2, "0")}:00`;
        const hourLabel = document.createElement("span");
        hourLabel.className = "calendar-hour";
        hourLabel.textContent = time;
        calendar.append(hourLabel);

        dates.forEach((date) => {
            const key = `${dateKey(date)}T${time}`;
            const isBooked = bookedSlots.has(key);
const isAvailable =
    bookedSlotsLoaded && availability.has(key) && key > now && !isBooked;
            const button = document.createElement("button");

            button.type = "button";
            button.className = "calendar-slot";
            button.disabled = !isAvailable;
            button.setAttribute(
                "aria-label",
                `${dateKey(date)}, ${time}, ${profileTimezone}, ` +
                (isAvailable ? "available" : "unavailable")
            );

if (isBooked) {
    button.textContent = "Booked";
    button.classList.add("booked");
    button.setAttribute("aria-label", `${dateKey(date)}, ${time}, booked`);
}
            if (isAvailable) {
                availableCount++;
                button.classList.add("available");
                button.textContent = time;
                button.setAttribute("aria-pressed", String(selectedSlot === key));
                button.addEventListener("click", () => {
                    if (key <= currentProfileTime()) {
                        selectedSlot = null;
                        renderCalendar();
                        return;
                    }

                    selectedSlot = key;
                    $("selected-time").textContent =
                        `${formatDate(date)}, ${time} (${profileTimezone})`;
                    renderCalendar();
                });
            }

            calendar.append(button);
        });
    }

    $("calendar-status").textContent = availableCount
        ? "Choose a highlighted time."
        : "No available times this week.";
}

$("previous-week").addEventListener("click", () => {
    week.setUTCDate(week.getUTCDate() - 7);
    renderCalendar();
});

$("next-week").addEventListener("click", () => {
    week.setUTCDate(week.getUTCDate() + 7);
    renderCalendar();
});

function waitForCurrentUser() {
    return new Promise((resolve) => {
        let unsubscribe = () => {};
        unsubscribe = onAuthStateChanged(
            auth,
            (user) => {
                unsubscribe();
                resolve(user);
            },
            () => {
                unsubscribe();
                resolve(null);
            }
        );
    });
}

function showLoginMessage() {
    messageStatus.replaceChildren(
        document.createTextNode("Log in to send a message. ")
    );

    const link = document.createElement("a");
    link.href = "login.html";
    link.textContent = "Log in";
    messageStatus.append(link);
}

function showChatsLink() {
    messageStatus.replaceChildren(document.createTextNode("Message sent. "));

    const link = document.createElement("a");
    link.href = "chat.html";
    link.textContent = "Open chats";
    messageStatus.append(link);
}

if (sendMessageButton && messageInput && messageStatus) {
sendMessageButton.addEventListener("click", async () => {
    if (sendingMessage) return;

    const message = messageInput.value.trim();

    if (!message) {
        messageStatus.textContent = "Write a message first.";
        messageInput.focus();
        return;
    }

    if (!uid || uid.includes("/")) {
        messageStatus.textContent = "This profile link is invalid.";
        return;
    }

    if (selectedSlot && selectedSlot <= currentProfileTime()) {
        selectedSlot = null;
        renderCalendar();
        messageStatus.textContent =
            "That time has passed. Choose another time or send without a time.";
        return;
    }

    sendingMessage = true;
    sendMessageButton.disabled = true;
    messageStatus.textContent = "Sending…";

    try {
        const user = await waitForCurrentUser();

        if (!user) {
            showLoginMessage();
            return;
        }

        if (user.uid === uid) {
            messageStatus.textContent =
                "You cannot send a message to your own profile.";
            return;
        }

        const members = [user.uid, uid].sort();
        const chatId = members.map(encodeURIComponent).join("|");
        const chatRef = doc(db, "chats", chatId);
        const existingChat = await getDoc(chatRef);

        if (existingChat.exists() && existingChat.data().deleting === true) {
            messageStatus.textContent =
                "This conversation is being deleted. Try again later.";
            return;
        }

        if (!existingChat.exists()) {
            try {
                await setDoc(chatRef, {
                    members,
                    createdAt: serverTimestamp()
                });
            } catch (error) {
                // Another user may have created the same deterministic chat first.
                if (!(await getDoc(chatRef)).exists()) throw error;
            }
        }

        const slot = selectedSlot;

if (slot && slot <= currentProfileTime()) {
    messageStatus.textContent = "That time has passed. Choose another time.";
    return;
}

const requestedTime = slot
    ? `Requested time: ${slot.replace("T", " ")} (${profileTimezone})`
    : "";

const messageText = [message, requestedTime].filter(Boolean).join("\n\n");
const messageRef = doc(collection(db, "chats", chatId, "messages"));
const batch = writeBatch(db);

batch.set(messageRef, {
    senderId: user.uid,
    text: messageText,
    createdAt: serverTimestamp()
});

if (slot) {
    const serviceId = new URLSearchParams(window.location.search).get("serviceId");

    if (!serviceId || serviceId.includes("/")) {
        messageStatus.textContent = "Choose a service before booking a time.";
        return;
    }

    const [serviceSnapshot, customerSnapshot] = await Promise.all([
        getDoc(doc(db, "services", serviceId)),
        getDoc(doc(db, "users", user.uid))
    ]);

    const service = serviceSnapshot.data();
    const customerNickname = customerSnapshot.data()?.nickname;

    if (!service || service.ownerId !== uid || service.active !== true) {
        messageStatus.textContent = "This service is no longer available.";
        return;
    }

    if (!customerNickname) {
        messageStatus.textContent = "Add a nickname in Settings before booking.";
        return;
    }

    const bookingRef = doc(db, "bookings", messageRef.id);
    const slotRef = doc(db, "publishedProfiles", uid, "bookedSlots", slot);

    batch.set(bookingRef, {
        customerId: user.uid,
        customerNickname,
        providerId: uid,
        serviceId,
        service: service.title,
        category: service.category,
        slot,
        timezone: profileTimezone,
        status: "confirmed",
        createdAt: serverTimestamp()
    });

    batch.set(slotRef, { bookingId: bookingRef.id });
}

await batch.commit();

messageInput.value = "";
showChatsLink();

if (slot) {
    selectedSlot = null;
    $("selected-time").textContent = "";
    renderCalendar();
    messageStatus.prepend("Booking confirmed. ");
}
        showChatsLink();
    } catch (error) {
        console.error("Could not send profile message:", error);
        messageStatus.textContent = error.code === "permission-denied"
            ? "Firebase denied the message. Check the Firestore chat rules."
            : "Could not send the message. Check your connection and try again.";
    } finally {
        sendingMessage = false;
        sendMessageButton.disabled = false;
    }
});
} else {
    console.error(
        "Public profile message form is missing its button or textarea. " +
        "Expected .register-button or #send-message-button and #booking-message."
    );
}

async function loadPublicProfile() {
    if (!uid || uid.includes("/")) {
        status.textContent = "Invalid profile link.";
        return;
    }

    if (sendMessageButton) sendMessageButton.disabled = true;

    try {
        const snapshot = await getDoc(doc(db, "publishedProfiles", uid));

        if (!snapshot.exists()) {
            status.textContent = "This profile is not published.";
            return;
        }

        const profile = snapshot.data();

        $("public-name").textContent = text(profile.name) || "User";

        const nickname = text(profile.nickname).trim();
        $("public-nickname").textContent = nickname
            ? `@${nickname.replace(/^@+/, "")}`
            : "";
        $("public-nickname").hidden = !nickname;
        $("public-service").textContent = text(profile.service);
        $("public-location").textContent = text(profile.location);
        $("public-description").textContent = text(profile.description);

        const avatar = $("public-avatar");
        const placeholder = $("public-avatar-placeholder");

        if (validImage(profile.avatar?.url)) {
            avatar.addEventListener("error", () => {
                avatar.hidden = true;
                placeholder.hidden = false;
            }, { once: true });
            avatar.src = profile.avatar.url;
            avatar.hidden = false;
            placeholder.hidden = true;
        }

        const skillsContainer = $("public-skills");
        skillsContainer.replaceChildren();

        if (Array.isArray(profile.skills)) {
            profile.skills.slice(0, 10).forEach((skill) => {
                if (typeof skill !== "string" || !skill.trim()) return;

                const chip = document.createElement("span");
                chip.className = "chip";
                chip.textContent = skill;
                skillsContainer.append(chip);
            });
        }

        $("public-skills-section").hidden =
            skillsContainer.childElementCount === 0;

        const gallery = $("public-gallery");
        gallery.replaceChildren();

        if (Array.isArray(profile.photos)) {
            profile.photos.slice(0, 6).forEach((photo, index) => {
                if (!validImage(photo?.url)) return;

                const image = document.createElement("img");
                image.src = photo.url;
                image.alt = `Example of work ${index + 1}`;
                image.loading = "lazy";
                image.addEventListener("error", () => {
                    image.remove();
                    $("public-photos-section").hidden =
                        gallery.childElementCount === 0;
                }, { once: true });
                gallery.append(image);
            });
        }

        $("public-photos-section").hidden = gallery.childElementCount === 0;
        profileTimezone = validTimezone(profile.timezone);
        availability = new Set(
            Array.isArray(profile.availability)
                ? profile.availability.filter((value) =>
                    typeof value === "string" &&
                    /^\d{4}-\d{2}-\d{2}T(?:0\d|1\d|2[0-3]):00$/.test(value)
                )
                : []
        );

        week = mondayOf(
            new Date(`${currentProfileTime().slice(0, 10)}T00:00:00Z`)
        );
        renderCalendar();
$("calendar-status").textContent = "Loading available times…";

onSnapshot(
    collection(db, "publishedProfiles", uid, "bookedSlots"),
    (snapshot) => {
        bookedSlots = new Set(snapshot.docs.map((item) => item.id));
        bookedSlotsLoaded = true;
        renderCalendar();

        if (selectedSlot && bookedSlots.has(selectedSlot) && !sendingMessage) {
            messageStatus.textContent =
                "This time was just booked. Please choose another time.";
        }
    },
    (error) => {
        console.error("Could not load booked times:", error);
        bookedSlotsLoaded = false;
        renderCalendar();
        $("calendar-status").textContent =
            "Could not load available times. Please refresh the page.";
    }
);
        document.title = `${text(profile.name) || "Profile"} — Loopy`;
        status.hidden = true;
        content.hidden = false;
        if (sendMessageButton) sendMessageButton.disabled = false;
    } catch (error) {
        console.error("Public profile loading failed:", error);
        status.textContent = "Could not load this profile. Please try again.";
    }
}

function setupPublishedProfileChat() {
    const link = document.getElementById("public-chat-link");
    const nicknameElement = document.getElementById("public-nickname");
    const uid = new URLSearchParams(window.location.search).get("uid");

    if (!link || !nicknameElement || !uid) return;

    function updateChatLink() {
        const nickname = nicknameElement.textContent
            .trim()
            .replace(/^@+/, "")
            .toLowerCase();

        if (!/^[a-z0-9_]{3,20}$/.test(nickname)) {
            link.hidden = true;
            link.removeAttribute("href");
            return;
        }

        const url = new URL("chat.html", window.location.href);
        url.searchParams.set("recipient", uid);
        url.searchParams.set("nickname", nickname);

        link.href = url.href;
        link.hidden = false;
    }

    updateChatLink();

    const observer = new MutationObserver(updateChatLink);
    observer.observe(nicknameElement, {
        childList: true,
        characterData: true,
        subtree: true
    });
}

setupPublishedProfileChat();

loadPublicProfile();
