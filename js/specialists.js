import { app, auth } from "./firebase.js";

import {
    getFirestore,
    collection,
    query,
    where,
    doc,
    getDoc,
    getDocs,
    limit,
    onSnapshot
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js";

const db = getFirestore(app);
const params = new URLSearchParams(window.location.search);

let category = params.get("category");
const requestedServiceId = params.get("serviceId");

const categories = {
    beauty: {
        title: "Beauty & Grooming",
        description: "Nails, hair, makeup & more"
    },
    tattoo: {
        title: "Tattoo & Piercing",
        description: "Tattoos, piercings & body art"
    },
    repairs: {
        title: "Home & Repairs",
        description: "Plumbing, electrical work & repairs"
    },
    cleaning: {
        title: "Cleaning & Household Help",
        description: "Cleaning, laundry & home organising"
    },
    wellness: {
        title: "Wellness & Fitness",
        description: "Massage, yoga & personal training"
    },
    food: {
        title: "Food & Catering",
        description: "Custom cakes, baked treats & catering"
    },
    tutoring: {
        title: "Lessons & Tutoring",
        description: "Languages, school subjects & music"
    },
    events: {
        title: "Events & Creative Services",
        description: "Photography, event decor & design"
    },
    other: {
        title: "Other services",
        description: "Explore more services and find the help you need"
    }
};

const title = document.getElementById("category-title");
const description = document.getElementById("category-description");
const servicesList = document.getElementById("public-services-list");
const servicesMessage = document.getElementById("services-message");

const searchInput = document.getElementById("service-search");
const locationFilter = document.getElementById("location-filter");
const priceFilter = document.getElementById("price-filter");
const detailsDialog = document.getElementById("service-details");

let services = [];
let servicesLoaded = false;
let linkMessage = "";

function normalizeText(value) {
    return String(value ?? "")
        .trim()
        .toLocaleLowerCase()
        .replace(/\s+/g, " ");
}

function formatCity(city) {
    return city === "Other" ? "Other city" : city || "City not specified";
}

function formatPrice(service) {
    return "€" + service.price.toFixed(2) + " / hour";
}

function hasValidPrice(service) {
    return typeof service.price === "number"
        && Number.isFinite(service.price)
        && service.price >= 0;
}

function getServicePhotos(service) {
    if (!Array.isArray(service.photos)) return [];

    return service.photos.filter((photo) =>
        typeof photo === "string" && photo.startsWith("data:image/jpeg;base64,")
    ).slice(0, 3);
}

function getServiceSummary(service) {
    if (service.summary?.trim()) return service.summary.trim();

    // Older listings only have a full description.
    const text = (service.description || "").trim();
    return text.length > 140 ? text.slice(0, 139) + "…" : text;
}

async function showProviderCard(ownerId) {
    const provider = document.getElementById("detail-provider");
    const label = document.getElementById("detail-provider-nickname")
        || document.getElementById("detail-provider-name");
    const photo = document.getElementById("detail-provider-photo");
    const initial = document.getElementById("detail-provider-initial");
    const subtitle = document.getElementById("detail-provider-subtitle");

    if (!provider || !label) return;

    provider.dataset.ownerId = ownerId;
    label.textContent = "Service provider";

    if (subtitle) subtitle.textContent = "";

    if (photo) {
        photo.onload = null;
        photo.hidden = true;
        photo.removeAttribute("src");
    }

    if (initial) {
        initial.hidden = false;
        initial.textContent = "L";
    }

    try {
        const snapshot = await getDoc(doc(db, "publishedProfiles", ownerId));

        if (provider.dataset.ownerId !== ownerId) return;

        const profile = snapshot.data() || {};
        let nickname = (profile.nickname || "").trim().replace(/^@+/, "");

        if (subtitle) subtitle.textContent = profile.service || "";

        const url = profile.avatar?.url;

        if (
            photo &&
            typeof url === "string" &&
            /^(https:\/\/|data:image\/(?:jpeg|png|webp|gif);base64,)/i.test(url)
        ) {
            photo.onload = () => {
                if (provider.dataset.ownerId !== ownerId) return;

                photo.hidden = false;
                if (initial) initial.hidden = true;
            };

            photo.src = url;
        }

        if (!nickname) {
            await auth.authStateReady();

            if (!auth.currentUser || provider.dataset.ownerId !== ownerId) return;

            const matches = await getDocs(query(
                collection(db, "nicknames"),
                where("uid", "==", ownerId),
                limit(1)
            ));

            if (provider.dataset.ownerId !== ownerId) return;

            nickname = matches.docs[0]?.id || "";
        }

        if (nickname) {
            label.textContent = nickname;
            if (initial) initial.textContent = nickname.charAt(0).toUpperCase();
        }
    } catch (error) {
        console.error("Could not load the service owner's nickname:", error);
    }
}

function renderGallery(service) {
    const gallery = detailsDialog.querySelector("#detail-gallery");
    const mainPhoto = detailsDialog.querySelector("#detail-photo");
    const thumbs = detailsDialog.querySelector("#detail-thumbs");
    const photos = getServicePhotos(service);

    thumbs.replaceChildren();
    mainPhoto.removeAttribute("src");
    gallery.hidden = photos.length === 0;
    detailsDialog.classList.toggle("without-photos", photos.length === 0);

    function selectPhoto(index) {
        mainPhoto.src = photos[index];
        mainPhoto.alt = service.title + " — photo " + (index + 1);

        Array.from(thumbs.children).forEach((thumb, i) => {
            thumb.setAttribute("aria-pressed", String(i === index));
        });
    }

    if (photos.length > 1) {
        photos.forEach((photo, index) => {
            const thumb = document.createElement("button");
            thumb.type = "button";
            thumb.setAttribute("aria-label", "Show photo " + (index + 1));

            const image = document.createElement("img");
            image.src = photo;
            image.alt = "";

            thumb.append(image);
            thumb.addEventListener("click", () => selectPhoto(index));
            thumbs.append(thumb);
        });
    }

    if (photos.length) selectPhoto(0);
}

// The catalogue and My bookings use the same service dialog.
function openServiceDetails(service) {
    detailsDialog.querySelector("#detail-category").textContent =
        categories[service.category]?.title || "Other services";

    detailsDialog.querySelector("#detail-title").textContent = service.title;

    detailsDialog.querySelector("#detail-description").textContent =
        service.description || getServiceSummary(service);

    detailsDialog.querySelector("#detail-price").textContent = formatPrice(service);

    detailsDialog.querySelector("#detail-city").textContent =
        "Location: " + formatCity(service.city);

    const profileURL = new URL("public-profile.html", window.location.href);
    profileURL.searchParams.set("uid", service.ownerId);
    profileURL.searchParams.set("serviceId", service.id);

    detailsDialog.querySelector("#detail-profile").href = profileURL.href;

    void showProviderCard(service.ownerId);
    renderGallery(service);
    detailsDialog.showModal();
}

function createServiceCard(service) {
    const card = document.createElement("article");
    card.className = "service-card service-preview";

    const photos = getServicePhotos(service);

    if (photos.length) {
        const cover = document.createElement("img");
        cover.className = "service-preview-cover";
        cover.src = photos[0];
        cover.alt = service.title;
        cover.loading = "lazy";
        card.append(cover);
    } else {
        card.classList.add("service-preview--no-photo");
    }

    const info = document.createElement("div");
    info.className = "service-preview-info";

    const heading = document.createElement("h2");
    heading.textContent = service.title;

    const location = document.createElement("p");
    location.className = "provider-location";
    location.textContent = formatCity(service.city);

    const summary = document.createElement("p");
    summary.textContent = getServiceSummary(service);

    const rate = document.createElement("strong");
    rate.textContent = formatPrice(service);

    const button = document.createElement("button");
    button.type = "button";
    button.className = "service-action";
    button.textContent = "View details";
    button.setAttribute("aria-haspopup", "dialog");
    button.addEventListener("click", () => openServiceDetails(service));

    info.append(heading, location, summary, rate, button);
    card.append(info);

    return card;
}

function renderFilteredServices() {
    if (!servicesLoaded) return;

    const search = normalizeText(searchInput.value);
    const city = locationFilter.value;
    const maxPrice = priceFilter.value === "" ? Infinity : Number(priceFilter.value);

    const filtered = services.filter((service) => {
        const text = normalizeText(
            [service.title, service.summary, service.description].join(" ")
        );

        return text.includes(search)
            && (!city || service.city === city)
            && service.price <= maxPrice;
    });

    servicesList.replaceChildren(...filtered.map(createServiceCard));

    if (linkMessage) {
        servicesMessage.textContent = linkMessage;
    } else if (!services.length) {
        servicesMessage.textContent = category
            ? "No services in this category yet."
            : "No services available yet.";
    } else {
        servicesMessage.textContent = filtered.length
            ? ""
            : "No services match your filters. Try different options.";
    }
}

function applyCategoryHeading() {
    if (!category) return;

    title.textContent = categories[category].title;
    description.textContent = categories[category].description;
    document.title = title.textContent + " — Loopy";
}

function subscribeToServices() {
    const conditions = [where("active", "==", true)];

    if (category) {
        conditions.push(where("category", "==", category));
    }

    servicesMessage.textContent = linkMessage || "Loading services…";

    onSnapshot(query(collection(db, "services"), ...conditions), (snapshot) => {
        services = snapshot.docs
            .map((item) => ({ ...item.data(), id: item.id }))
            .filter(hasValidPrice);

        servicesLoaded = true;
        renderFilteredServices();
    }, (error) => {
        console.error("Could not load services:", error);

        servicesLoaded = false;
        services = [];
        servicesList.replaceChildren();
        servicesMessage.textContent = linkMessage || "Could not load services.";
    });
}

async function openBookedService(serviceId) {
    servicesMessage.textContent = "Opening service…";

    try {
        if (serviceId && !serviceId.includes("/")) {
            await auth.authStateReady();

            const snapshot = await getDoc(doc(db, "services", serviceId));
            const service = snapshot.data();

            if (service?.active === true && hasValidPrice(service)) {
                category = Object.hasOwn(categories, service.category)
                    ? service.category
                    : null;

                applyCategoryHeading();
                servicesMessage.textContent = "";
                openServiceDetails({ ...service, id: snapshot.id });

                // Load the catalogue when the visitor closes the service dialog.
                detailsDialog.addEventListener("close", () => {
                    const url = new URL(window.location.href);
                    url.searchParams.delete("serviceId");

                    if (category) url.searchParams.set("category", category);

                    window.history.replaceState(window.history.state, "", url);
                    subscribeToServices();
                }, { once: true });

                return;
            }
        }

        linkMessage = "This service is no longer available.";
    } catch (error) {
        console.error("Could not open the booked service:", error);

        linkMessage = error.code === "permission-denied"
            ? "This service is unavailable."
            : "Could not load this service. Please refresh the page to try again.";
    }

    subscribeToServices();
}

for (const [control, event] of [
    [searchInput, "input"],
    [locationFilter, "change"],
    [priceFilter, "change"]
]) {
    control.addEventListener(event, () => {
        linkMessage = "";
        renderFilteredServices();
    });
}

if (category && !Object.hasOwn(categories, category)) {
    servicesMessage.textContent = "Choose a valid category.";
} else {
    applyCategoryHeading();

    if (requestedServiceId !== null) {
        void openBookedService(requestedServiceId);
    } else {
        subscribeToServices();
    }
}