import { app, auth } from "./firebase.js";

import {
    onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js";

import {
    addDoc,
    collection,
    deleteDoc,
    doc,
    getDoc,
    getFirestore,
    onSnapshot,
    query,
    runTransaction,
    serverTimestamp,
    updateDoc,
    where
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js";

const db = getFirestore(app);
const byId = (id) => document.getElementById(id);

const addButton = byId("add-service-button");
const dialog = byId("service-dialog");
const form = byId("service-form");
const fields = form.elements;
const photoInput = byId("service-photos");
const saveButton = form.querySelector('[type="submit"]');
const cancelButton = byId("cancel-service-button");
const formMessage = byId("form-message");
const listingsMessage = byId("listings-message");
const servicesList = byId("services-list");
const servicesPanel = servicesList.closest(".services-panel");

let currentUser = null;
let subscriptions = [];
let editingServiceId = null;
let saving = false;

const categoryLabels = new Map(
    Array.from(fields.category.options, (option) => [
        option.value,
        option.textContent.trim()
    ])
);

const allowedCities = new Set(
    Array.from(fields.city.options, (option) => option.value).filter(Boolean)
);

const priceFormat = new Intl.NumberFormat("en-IE", {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
});

const monthFormat = new Intl.DateTimeFormat("en", {
    month: "short",
    timeZone: "UTC"
});

const dayFormat = new Intl.DateTimeFormat("en-GB", {
    dateStyle: "full",
    timeZone: "UTC"
});

function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
}

function action(label, className, callback) {
    const button = element("button", className, label);
    button.type = "button";
    button.addEventListener("click", callback);
    return button;
}

function updateStickyPanel() {
    servicesPanel.toggleAttribute(
        "data-fits-viewport",
        servicesPanel.getBoundingClientRect().height <= window.innerHeight - 32
    );
}

new ResizeObserver(updateStickyPanel).observe(servicesPanel);
window.addEventListener("resize", updateStickyPanel);

// Service photo editor

const photoLimit = 3;
const photoHint = byId("service-photos-hint");
const photoPicker = photoInput.closest(".photo-picker");
const photoCount = byId("photo-selection");
const photoLabel = form.querySelector('label[for="service-photos"]');

const photoHeading = element("div");
Object.assign(photoHeading.style, {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: "8px"
});

photoLabel.before(photoHeading);
photoHeading.append(photoLabel, photoCount);

const photoPreviews = element("ul", "photo-previews");
photoPreviews.setAttribute("aria-label", "Service photo previews");
photoPreviews.style.userSelect = "none";
photoPreviews.style.webkitUserSelect = "none";
photoPreviews.style.webkitTouchCallout = "none";
photoPicker.after(photoPreviews);

const photoError = element("p", "photo-error");
photoError.setAttribute("role", "status");
photoHint.after(photoError);

let photoDraft = null;
let drag = null;

async function encodeServicePhotos(files) {
    if (files.length > photoLimit) {
        throw new Error("Choose up to 3 photos.");
    }

    const photos = [];

    for (const file of files) {
        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
            throw new Error("Choose JPG, PNG or WebP photos.");
        }

        if (file.size > 10 * 1024 * 1024) {
            throw new Error("Each photo must be 10 MB or smaller.");
        }

        let bitmap;

        try {
            bitmap = await createImageBitmap(file);

            const canvas = document.createElement("canvas");
            const context = canvas.getContext("2d");
            let photo;

            for (const maxSide of [1000, 800, 600, 400, 280]) {
                const scale = Math.min(
                    1,
                    maxSide / Math.max(bitmap.width, bitmap.height)
                );

                canvas.width = Math.max(1, Math.round(bitmap.width * scale));
                canvas.height = Math.max(1, Math.round(bitmap.height * scale));

                context.fillStyle = "#fff";
                context.fillRect(0, 0, canvas.width, canvas.height);
                context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

                photo = canvas.toDataURL("image/jpeg", 0.76);
                if (photo.length <= 220000) break;
            }

            if (!photo.startsWith("data:image/jpeg;base64,") || photo.length > 220000) {
                throw new Error("Image too large");
            }

            photos.push(photo);
        } catch {
            throw new Error("Could not prepare the photo. Try a smaller image.");
        } finally {
            bitmap?.close();
        }
    }

    return photos;
}

function samePhotos(first, second) {
    return first.length === second.length
        && first.every((photo, index) => photo === second[index]);
}

function clearDrag() {
    if (!drag) return;

    clearTimeout(drag.timer);

    const item = drag.item;
    item.style.transform = "";
    item.style.zIndex = "";
    item.style.boxShadow = "";
    item.style.cursor = "grab";

    for (const tile of photoPreviews.children) {
        tile.style.outline = "";
    }

    drag = null;
}

function reorderPhoto(from, to) {
    if (!dialog.open || !photoDraft || photoDraft.preparing || saving) return;

    const photos = photoDraft.photos;

    if (from === to || from < 0 || to < 0 || from >= photos.length || to >= photos.length) {
        return;
    }

    const [photo] = photos.splice(from, 1);
    photos.splice(to, 0, photo);

    renderPhotoEditor();
    photoPreviews.children[to].focus({ preventScroll: true });
}

function liftPhoto() {
    if (!drag) return;

    if (!dialog.open || !drag.item.isConnected || saving || photoDraft?.preparing) {
        clearDrag();
        return;
    }

    // Keep the original slot positions while the lifted tile follows the finger.
    drag.boxes = Array.from(
        photoPreviews.children,
        (tile) => tile.getBoundingClientRect()
    );

    drag.item.style.zIndex = "2";
    drag.item.style.cursor = "grabbing";
    drag.item.style.boxShadow = "0 6px 16px rgb(45 31 66 / 22%)";
    drag.item.style.transform = "translateY(-3px) scale(1.035)";
}

function startDrag(target, x, y, touchId = null) {
    clearDrag();

    if (!photoDraft || saving || photoDraft.preparing || photoDraft.photos.length < 2) {
        return;
    }

    const item = target.closest(".photo-preview");
    if (!item || target.closest("button")) return;

    const from = Array.from(photoPreviews.children).indexOf(item);
    if (from < 0) return;

    drag = { item, from, x, y, touchId, boxes: null, timer: null };

    if (touchId !== null) {
        drag.timer = setTimeout(liftPhoto, 450);
    }
}

function dropIndex(x, y) {
    return drag.boxes.findIndex((box) =>
        x >= box.left - 4 &&
        x <= box.right + 4 &&
        y >= box.top &&
        y <= box.bottom
    );
}

function moveDrag(x, y) {
    const dx = x - drag.x;
    const dy = y - drag.y;

    if (!drag.boxes) {
        if (Math.hypot(dx, dy) < 7) return;

        // Moving before the long press lets the browser scroll the form.
        if (drag.touchId !== null) {
            clearDrag();
            return;
        }

        liftPhoto();
        if (!drag) return;
    }

    drag.item.style.transform = `translate(${dx}px, ${dy - 3}px) scale(1.035)`;

    const to = dropIndex(x, y);

    Array.from(photoPreviews.children).forEach((tile, index) => {
        tile.style.outline = index === to && to !== drag.from
            ? "2px solid #f4ad32"
            : "";
    });
}

function finishDrag(x, y) {
    const from = drag.from;
    const to = drag.boxes ? dropIndex(x, y) : -1;

    clearDrag();
    reorderPhoto(from, to);
}

// Touch controls

photoPreviews.addEventListener("touchstart", (event) => {
    if (event.touches.length !== 1) {
        clearDrag();
        return;
    }

    const touch = event.changedTouches[0];
    startDrag(event.target, touch.clientX, touch.clientY, touch.identifier);
}, { passive: true });

photoPreviews.addEventListener("touchmove", (event) => {
    if (!drag || drag.touchId === null) return;

    const touch = event.touches[0];

    if (
        event.touches.length !== 1 ||
        touch.identifier !== drag.touchId ||
        !event.cancelable
    ) {
        clearDrag();
        return;
    }

    if (drag.boxes) event.preventDefault();
    moveDrag(touch.clientX, touch.clientY);
}, { passive: false });

photoPreviews.addEventListener("touchend", (event) => {
    if (!drag || drag.touchId === null) return;

    const touch = Array.from(event.changedTouches).find(
        (point) => point.identifier === drag.touchId
    );

    if (!touch) return;

    if (drag.boxes && event.cancelable) event.preventDefault();
    finishDrag(touch.clientX, touch.clientY);
}, { passive: false });

photoPreviews.addEventListener("touchcancel", clearDrag);

photoPreviews.addEventListener("contextmenu", (event) => {
    if (drag && drag.touchId !== null) event.preventDefault();
});

// Mouse and keyboard controls

photoPreviews.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return;

    startDrag(event.target, event.clientX, event.clientY);
    if (drag) event.preventDefault();
});

window.addEventListener("mousemove", (event) => {
    if (!drag || drag.touchId !== null) return;

    if (!(event.buttons & 1)) {
        clearDrag();
        return;
    }

    moveDrag(event.clientX, event.clientY);
});

window.addEventListener("mouseup", (event) => {
    if (drag && drag.touchId === null && event.button === 0) {
        finishDrag(event.clientX, event.clientY);
    }
});

window.addEventListener("blur", clearDrag);
window.addEventListener("resize", clearDrag);
dialog.addEventListener("scroll", clearDrag, { passive: true });

photoPreviews.addEventListener("keydown", (event) => {
    if (event.target.parentElement !== photoPreviews) return;
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;

    event.preventDefault();

    const from = Array.from(photoPreviews.children).indexOf(event.target);
    reorderPhoto(from, from + (event.key === "ArrowLeft" ? -1 : 1));
});

function renderPhotoEditor() {
    clearDrag();
    if (!photoDraft) return;

    const { photos, preparing } = photoDraft;
    const full = photos.length >= photoLimit;
    const busy = saving || preparing;

    photoInput.disabled = busy || full;
    photoPicker.style.display = full ? "none" : "";
    saveButton.disabled = busy;

    photoPicker.querySelector(".photo-picker-button").textContent = "Add photos";

    photoCount.textContent = preparing
        ? "Preparing photos…"
        : `${photos.length} / ${photoLimit} photos`;

    photoHint.textContent = photos.length > 1
        ? "Hold and drag to reorder. The first photo is the cover."
        : "Add up to 3 photos. The first is the cover.";

    photoPreviews.replaceChildren();

    photos.forEach((src, index) => {
        const item = element("li", "photo-preview");

        if (photos.length > 1 && !busy) {
            item.tabIndex = 0;
            item.style.cursor = "grab";
            item.setAttribute(
                "aria-label",
                `Photo ${index + 1} of ${photos.length}. Use left or right arrow to move.`
            );
            item.setAttribute("aria-keyshortcuts", "ArrowLeft ArrowRight");
        }

        const image = element("img");
        image.draggable = false;
        image.src = src;
        image.alt = index === 0 ? "Service cover photo" : `Service photo ${index + 1}`;
        item.append(image);

        if (index === 0) {
            item.append(element("span", "photo-cover", "Cover"));
        }

        const remove = action("×", "photo-remove", () => {
            if (saving || photoDraft?.photos !== photos || photoDraft.preparing) return;

            photos.splice(index, 1);
            photoError.textContent = "";
            renderPhotoEditor();

            const buttons = photoPreviews.querySelectorAll("button");
            const nextButton = buttons[Math.min(index, buttons.length - 1)];
            (nextButton || photoInput).focus();
        });

        remove.disabled = busy;
        remove.setAttribute("aria-label", `Remove photo ${index + 1}`);

        item.append(remove);
        photoPreviews.append(item);
    });
}

photoInput.addEventListener("change", async () => {
    const files = Array.from(photoInput.files);
    const draft = photoDraft;

    // Earlier selections live in the draft, so the picker can be opened again.
    photoInput.value = "";

    if (!draft || !dialog.open || saving || draft.preparing || !files.length) return;

    photoError.textContent = "";
    const available = photoLimit - draft.photos.length;

    if (files.length > available) {
        photoError.textContent = available === 1
            ? "One space left. Choose one photo."
            : `Choose up to ${available} more photos.`;
        return;
    }

    draft.preparing = true;
    renderPhotoEditor();

    try {
        const added = await encodeServicePhotos(files);

        if (photoDraft === draft && dialog.open) {
            draft.photos.push(...added);
        }
    } catch (error) {
        if (photoDraft === draft && dialog.open) {
            photoError.textContent = error.message;
        }
    } finally {
        draft.preparing = false;

        if (photoDraft === draft && dialog.open) {
            renderPhotoEditor();
        }
    }
});

dialog.addEventListener("close", () => {
    if (dialog.open) return;

    clearDrag();
    photoDraft = null;
    photoPreviews.replaceChildren();
    photoError.textContent = "";
    photoInput.value = "";
});

// Create and edit services

function openServiceForm(service = null) {
    if (!currentUser || saving || (service && service.ownerId !== currentUser.uid)) {
        return;
    }

    editingServiceId = service?.id ?? null;
    form.reset();

    const original = Array.isArray(service?.photos) ? service.photos.slice() : [];

    photoDraft = {
        original,
        photos: original.slice(),
        preparing: false
    };

    photoError.textContent = "";
    formMessage.textContent = "";
    renderPhotoEditor();

    if (service) {
        fields.title.value = service.title ?? "";
        fields.summary.value = service.summary || (service.description || "").slice(0, 140);
        fields.description.value = service.description ?? "";
        fields.price.value = service.price ?? "";
        fields.category.value = service.category ?? "";
        fields.city.value = service.city ?? "";
    }

    byId("dialog-heading").textContent = service ? "Edit service" : "Add service";
    dialog.showModal();
}

addButton.disabled = true;
addButton.addEventListener("click", () => openServiceForm());

cancelButton.addEventListener("click", () => {
    if (!saving) dialog.close();
});

dialog.addEventListener("cancel", (event) => {
    if (saving) event.preventDefault();
});

form.addEventListener("submit", async (event) => {
    event.preventDefault();

    if (saving || !currentUser || !photoDraft || photoDraft.preparing) return;

    const title = fields.title.value.trim();
    const summary = fields.summary.value.trim();
    const description = fields.description.value.trim();
    const category = fields.category.value;
    const city = fields.city.value;
    const price = fields.price.valueAsNumber;

    if (!title || title.length > 80 || !description || description.length > 500) {
        formMessage.textContent =
            "Enter a service name (up to 80 characters) and a description (up to 500).";
        return;
    }

    if (!summary || summary.length > 140) {
        formMessage.textContent = "Enter a short description of up to 140 characters.";
        return;
    }

    if (!category || !categoryLabels.has(category) || !allowedCities.has(city)) {
        formMessage.textContent = "Choose a category and a city.";
        return;
    }

    if (!Number.isFinite(price) || price < 0 || price > 100000) {
        formMessage.textContent = "Enter a valid price.";
        return;
    }

    const userId = currentUser.uid;
    const serviceId = editingServiceId;
    const data = { title, summary, description, category, city, price };
    const { original, photos } = photoDraft;
    const photosChanged = !samePhotos(original, photos);

    if (photosChanged) data.photos = photos.slice();

    saving = true;
    saveButton.disabled = true;
    cancelButton.disabled = true;
    addButton.disabled = true;
    renderPhotoEditor();
    formMessage.textContent = "Saving…";

    try {
        if (auth.currentUser?.uid !== userId) return;

        if (serviceId && photosChanged) {
            const ref = doc(db, "services", serviceId);

            await runTransaction(db, async (transaction) => {
                const snapshot = await transaction.get(ref);
                const currentPhotos = snapshot.data()?.photos ?? [];

                if (
                    !Array.isArray(currentPhotos) ||
                    (!samePhotos(currentPhotos, original) && !samePhotos(currentPhotos, photos))
                ) {
                    throw new Error("photos-changed");
                }

                transaction.update(ref, data);
            });
        } else if (serviceId) {
            await updateDoc(doc(db, "services", serviceId), data);
        } else {
            await addDoc(collection(db, "services"), {
                ...data,
                ownerId: userId,
                active: true,
                createdAt: serverTimestamp()
            });
        }

        if (auth.currentUser?.uid === userId) dialog.close();
    } catch (error) {
        console.error(error);

        if (auth.currentUser?.uid === userId) {
            formMessage.textContent = error.message === "photos-changed"
                ? "The photos changed in another window. Reopen this service to edit the latest photos."
                : "Could not save this service. Please try again.";
        }
    } finally {
        saving = false;
        saveButton.disabled = false;
        cancelButton.disabled = false;
        addButton.disabled = !currentUser;

        if (dialog.open) renderPhotoEditor();
    }
});

async function deleteService(service, menu) {
    if (saving || currentUser?.uid !== service.ownerId) return;

    const confirmed = window.confirm(
        `Delete the service "${service.title}"? This cannot be undone.`
    );

    if (!confirmed) return;

    const buttons = menu.querySelectorAll("button");
    buttons.forEach((button) => { button.disabled = true; });

    try {
        await deleteDoc(doc(db, "services", service.id));
    } catch (error) {
        console.error(error);
        buttons.forEach((button) => { button.disabled = false; });
        listingsMessage.textContent = "Could not delete the service.";
    }
}

function serviceMenu(service) {
    const menu = element("details", "service-menu");
    menu.name = "listing-actions";

    const toggle = element("summary", "", "···");
    toggle.setAttribute("aria-label", "Actions for " + service.title);

    const actions = element("div", "service-actions");

    actions.append(
        action("Edit", "", () => {
            menu.open = false;
            openServiceForm(service);
        }),
        action("Delete", "delete-service", () => deleteService(service, menu))
    );

    menu.append(toggle, actions);
    return menu;
}

document.addEventListener("click", (event) => {
    for (const menu of servicesList.querySelectorAll("details[open]")) {
        if (!menu.contains(event.target)) menu.open = false;
    }
});

document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;

    const openMenu = servicesList.querySelector("details[open]");

    if (openMenu) {
        openMenu.open = false;
        openMenu.querySelector("summary").focus();
    }
});

function serviceCard(service) {
    const card = element("article", "service-card");
    const info = element("div", "service-info");
    const cover = service.photos?.[0];

    if (cover) {
        const photo = element("img", "service-image");
        photo.src = cover;
        photo.alt = "";
        photo.loading = "lazy";
        card.append(photo);
    } else if (service.category) {
        info.append(element(
            "span",
            "service-category",
            categoryLabels.get(service.category) || service.category
        ));
    }

    const heading = element("div", "service-heading");
    heading.append(element("h3", "", service.title), serviceMenu(service));

    const city = service.city === "Other"
        ? "Other city"
        : service.city || "City not specified";

    const footer = element("div", "service-footer");
    const price = element("span");

    price.append("From ", element("strong", "", priceFormat.format(service.price)), " / h");

    const status = element(
        "span",
        service.active ? "service-status active" : "service-status",
        service.active ? "Active" : "Inactive"
    );

    footer.append(price, status);
    info.append(
        heading,
        element("p", "service-location", city),
        element("p", "service-summary", service.summary || service.description),
        footer
    );

    card.append(info);
    return card;
}

function renderServices(services) {
    byId("active-count").textContent = services.filter((service) => service.active).length;
    byId("empty-message").hidden = services.length > 0;
    servicesList.replaceChildren(...services.map(serviceCard));
}

// Bookings

async function cancelBooking(booking, button) {
    if (!currentUser || ![booking.customerId, booking.providerId].includes(currentUser.uid)) {
        return;
    }

    const when = [
        String(booking.slot || "").replace("T", " "),
        booking.timezone
    ].filter(Boolean).join(" · ");

    if (!window.confirm(`Cancel "${booking.service}" on ${when}?`)) return;

    button.disabled = true;
    button.textContent = "Cancelling…";

    try {
        const bookingRef = doc(db, "bookings", booking.id);
        const slotRef = doc(
            db, "publishedProfiles", booking.providerId, "bookedSlots", booking.slot
        );

        await runTransaction(db, async (transaction) => {
            const slot = await transaction.get(slotRef);

            if (slot.data()?.bookingId === booking.id) {
                transaction.delete(slotRef);
            }

            transaction.delete(bookingRef);
        });
    } catch (error) {
        console.error(error);
        button.disabled = false;
        button.textContent = "Cancel booking";
        window.alert("Could not cancel this booking. Refresh the page and try again.");
    }
}

function localSlotNow(timeZone) {
    const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23"
    }).formatToParts(new Date());

    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}

function formatDayTile(day) {
    const date = new Date(day + "T12:00:00Z");

    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(date.getTime())) {
        return element("span", "date-tile", "Date TBD");
    }

    const time = element("time", "date-tile");
    time.dateTime = day;
    time.setAttribute("aria-label", dayFormat.format(date));

    time.append(
        element("span", "", monthFormat.format(date).toUpperCase()),
        element("strong", "", day.slice(-2))
    );

    return time;
}

const bookingContacts = new Map();

function cleanNickname(value) {
    return typeof value === "string"
        ? value.trim().replace(/^@/, "").toLowerCase()
        : "";
}

function getBookingContact(otherUid, userId) {
    if (bookingContacts.has(otherUid)) return bookingContacts.get(otherUid);

    const reading = (async () => {
        try {
            const profile = await getDoc(doc(db, "publishedProfiles", otherUid));
            const nickname = cleanNickname(profile.data()?.nickname);

            if (/^[a-z0-9_]{3,20}$/.test(nickname)) {
                return {
                    nickname,
                    params: new URLSearchParams({ recipient: otherUid, nickname })
                };
            }
        } catch {
            // An existing chat can still be opened without a published profile.
        }

        const chatId = [userId, otherUid].sort().map(encodeURIComponent).join("|");
        const chat = await getDoc(doc(db, "chats", chatId));

        return chat.exists()
            ? { params: new URLSearchParams({ chat: chatId }) }
            : null;
    })();

    bookingContacts.set(otherUid, reading);
    return reading;
}

function bookingPerson(otherUid, savedNickname, incoming) {
    const nickname = cleanNickname(savedNickname);
    const label = nickname ? "@" + nickname : incoming ? "client" : "service provider";
    const holder = element("span", "", label);

    if (!otherUid || !currentUser || currentUser.uid === otherUid) return holder;

    const userId = currentUser.uid;
    const link = element("a", "booking-person", label);
    link.title = "Open conversation";

    if (/^[a-z0-9_]{3,20}$/.test(nickname)) {
        link.href = "chat.html?" + new URLSearchParams({ recipient: otherUid, nickname });
        holder.replaceChildren(link);
    }

    getBookingContact(otherUid, userId).then((contact) => {
        if (!contact || currentUser?.uid !== userId) return;

        link.href = "chat.html?" + contact.params;

        if (contact.nickname) link.textContent = "@" + contact.nickname;

        holder.replaceChildren(link);
    }).catch(() => {
        // Keep the booking visible when its contact cannot be loaded.
    });

    return holder;
}

const bookedServices = new Map();

function getBookedService(serviceId) {
    if (!bookedServices.has(serviceId)) {
        const request = getDoc(doc(db, "services", serviceId))
            .then((snapshot) => snapshot.data());

        bookedServices.set(serviceId, request);

        request.catch(() => {
            if (bookedServices.get(serviceId) === request) {
                bookedServices.delete(serviceId);
            }
        });
    }

    return bookedServices.get(serviceId);
}

function bookingCard(booking, incoming) {
    const card = element("article", "booking-card");
    const info = element("div", "booking-info");

    const time = element(
        "p", "booking-time", booking.slot?.split("T")[1]?.slice(0, 5) || "Time TBD"
    );

    if (booking.timezone) {
        time.title = booking.timezone;

        if (booking.timezone !== Intl.DateTimeFormat().resolvedOptions().timeZone) {
            time.append(" ", element("span", "booking-zone", `(${booking.timezone})`));
        }
    }

    info.append(time, element("h3", "booking-title", booking.service || "Service"));

    const name = incoming ? booking.customerNickname : booking.providerNickname;
    const otherUid = incoming ? booking.customerId : booking.providerId;
    const details = element("p", "booking-details");

    if (name || otherUid) {
        details.append(
            incoming ? "Booked by " : "With ",
            bookingPerson(otherUid, name, incoming)
        );
    }

    const metadata = booking.city || (
        incoming ? categoryLabels.get(booking.category) || booking.category : ""
    );

    if (metadata) details.append(details.hasChildNodes() ? " · " : "", metadata);
    if (details.hasChildNodes()) info.append(details);

    const hasServiceLink = !incoming
        && typeof booking.serviceId === "string"
        && booking.serviceId.length > 0
        && !booking.serviceId.includes("/");

    if (hasServiceLink && !booking.city && otherUid) {
        getBookedService(booking.serviceId).then((service) => {
            if (service?.ownerId === otherUid && service.city) {
                details.append(" · ", service.city === "Other" ? "Other city" : service.city);
            }
        }).catch(() => {
            // A booking may outlive its service listing.
        });
    }

    const status = booking.status || "requested";
    const statusLabel = status.charAt(0).toUpperCase() + status.slice(1);
    const statusClass = ["confirmed", "requested"].includes(status) ? " is-" + status : "";

    info.append(element("span", "booking-status" + statusClass, statusLabel));

    const actions = element("div", "booking-actions");

    if (hasServiceLink) {
        const link = element("a", "view-service", "View service →");
        link.href = "specialists.html?" + new URLSearchParams({ serviceId: booking.serviceId });
        actions.append(link);
    }

    actions.append(action(
        "Cancel booking",
        "cancel-booking-button",
        (event) => cancelBooking(booking, event.currentTarget)
    ));

    card.append(info, actions);
    return card;
}

const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

function renderBookings(container, bookings, incoming) {
    const datesByZone = new Map();
    const groups = new Map();

    for (const booking of bookings) {
        const zone = booking.timezone || localZone;

        if (!datesByZone.has(zone)) {
            try {
                datesByZone.set(zone, localSlotNow(zone));
            } catch {
                datesByZone.set(zone, localSlotNow(localZone));
            }
        }

        const slot = typeof booking.slot === "string" ? booking.slot : "";
        const past = Boolean(slot && slot < datesByZone.get(zone));
        const day = slot.slice(0, 10);
        const key = (past ? "past-" : "upcoming-") + day;

        if (!groups.has(key)) groups.set(key, { day, past, rows: [] });
        groups.get(key).rows.push(booking);
    }

    const sortedGroups = Array.from(groups.values()).sort((a, b) => {
        if (a.past !== b.past) return a.past ? 1 : -1;
        return a.past ? b.day.localeCompare(a.day) : a.day.localeCompare(b.day);
    });

    const fragment = document.createDocumentFragment();

    for (const { day, past, rows } of sortedGroups) {
        const group = element("div", "booking-day");
        const entries = element("div");

        rows.sort((a, b) => {
            const order = String(a.slot || "").localeCompare(String(b.slot || ""));
            return past ? -order : order;
        });

        for (const booking of rows) {
            entries.append(bookingCard(booking, incoming));
        }

        group.append(formatDayTile(day), entries);
        fragment.append(group);
    }

    container.replaceChildren(fragment);
}

const bookingViews = [
    {
        field: "providerId",
        list: byId("incoming-bookings-list"),
        count: byId("incoming-bookings-count"),
        empty: "No one has booked your services yet."
    },
    {
        field: "customerId",
        list: byId("my-bookings-list"),
        count: byId("my-bookings-count"),
        empty: "You haven’t booked any services yet."
    }
];

function watchBookings(user, view) {
    const request = query(
        collection(db, "bookings"),
        where(view.field, "==", user.uid)
    );

    view.list.replaceChildren(element("p", "", "Loading bookings…"));

    return onSnapshot(request, (snapshot) => {
        if (auth.currentUser?.uid !== user.uid) return;

        view.count.textContent = String(snapshot.size);

        if (snapshot.empty) {
            view.list.replaceChildren(element("p", "", view.empty));
            return;
        }

        const bookings = snapshot.docs.map((item) => ({
            ...item.data(),
            id: item.id
        }));

        renderBookings(view.list, bookings, view.field === "providerId");
    }, (error) => {
        if (auth.currentUser?.uid !== user.uid) return;

        console.error("Could not load bookings:", error);
        view.count.textContent = "";
        view.list.replaceChildren(element("p", "", "Could not load bookings."));
    });
}

for (const radio of [byId("show-incoming"), byId("show-mine")]) {
    radio.addEventListener("change", () => {
        const url = new URL(window.location.href);
        url.hash = byId("show-mine").checked ? "my-bookings" : "";
        window.history.replaceState(window.history.state, "", url);
    });
}

onAuthStateChanged(auth, (user) => {
    for (const stop of subscriptions) stop();

    subscriptions = [];
    bookingContacts.clear();
    bookedServices.clear();
    currentUser = user;
    editingServiceId = null;

    if (dialog.open) dialog.close();

    addButton.disabled = !user || saving;
    servicesList.replaceChildren();
    byId("active-count").textContent = "0";
    byId("empty-message").hidden = true;

    const initialTab = window.location.hash === "#my-bookings"
        ? "show-mine"
        : "show-incoming";

    byId(initialTab).checked = true;

    for (const view of bookingViews) {
        view.count.textContent = "";
        view.list.replaceChildren(element("p", "", "Log in to view your bookings."));
    }

    if (!user) {
        listingsMessage.textContent = "Log in to add and view your services.";
        return;
    }

    listingsMessage.textContent = "Loading services…";

    const request = query(
        collection(db, "services"),
        where("ownerId", "==", user.uid)
    );

    subscriptions.push(onSnapshot(request, (snapshot) => {
        if (auth.currentUser?.uid !== user.uid) return;

        renderServices(snapshot.docs.map((item) => ({
            ...item.data(),
            id: item.id
        })));

        listingsMessage.textContent = "";
    }, (error) => {
        if (auth.currentUser?.uid !== user.uid) return;

        console.error("Could not load services:", error);
        listingsMessage.textContent = "Could not load services. Please try again.";
    }));

    for (const view of bookingViews) {
        subscriptions.push(watchBookings(user, view));
    }
});