const $ = id => document.getElementById(id);

const form = $("profile-form");
const fields = $("profile-fields");
const status = $("status");
const description = $("description");
const descriptionCount = $("description-count");
const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

$("timezone").textContent = timezone;

let api;
let currentUser = null;
let accountGeneration = 0;
let saving = false;
let dirty = false;
let skills = [];
let gallery = [];
let avatar = null;
let slots = new Set();
let week = monday(new Date());
const previews = new Set();

function message(text, type = "") {
    status.textContent = text;
    status.className = `status ${type}`;
}

function markDirty() {
    dirty = true;
}

function updateDescriptionCount() {
    descriptionCount.textContent = `${description.value.length} / 500`;
}

description.addEventListener("input", updateDescriptionCount);

function monday(date) {
    const result = new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate()
    );
    result.setDate(result.getDate() - (result.getDay() + 6) % 7);
    return result;
}

function localDate(date) {
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0")
    ].join("-");
}

function isFuture(value) {
    return new Date(value).getTime() > Date.now();
}

function storedPhoto(value) {
    if (!value || typeof value.url !== "string") return null;

    const base64 =
        value.url.length <= 70000 &&
        /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value.url);

    let https = false;

    try {
        https = new URL(value.url).protocol === "https:";
    } catch {}

    if (!base64 && !https) return null;

    return {
        url: value.url,
        path: typeof value.path === "string" ? value.path : null
    };
}

function clearPreviews() {
    previews.forEach(URL.revokeObjectURL);
    previews.clear();
}

function newPhoto(file) {
    const url = URL.createObjectURL(file);
    previews.add(url);

    return {
        file,
        url,
        path: `profiles/${currentUser.uid}/${crypto.randomUUID()}`
    };
}

function checkPhoto(file) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
        throw new Error("Choose a JPG, PNG or WEBP image.");
    }

    if (!file.size || file.size > 5 * 1024 * 1024) {
        throw new Error("Each photo must be between 1 byte and 5 MB.");
    }
}

function renderAvatar() {
    $("avatar-image").hidden = !avatar;
    $("avatar-placeholder").hidden = Boolean(avatar);
    $("remove-avatar").hidden = !avatar;

    if (avatar) {
        $("avatar-image").src = avatar.url;
    } else {
        $("avatar-image").removeAttribute("src");
    }
}

function renderSkills() {
    $("skills-list").replaceChildren();

    skills.forEach((skill, index) => {
        const chip = document.createElement("span");
        chip.className = "chip";
        chip.append(document.createTextNode(skill));

        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "×";
        remove.setAttribute("aria-label", `Remove ${skill}`);

        remove.onclick = () => {
            skills.splice(index, 1);
            renderSkills();
            markDirty();
        };

        chip.append(remove);
        $("skills-list").append(chip);
    });
}

function addSkill() {
    const input = $("skill-input");
    const value = input.value.trim();

    if (!value) return;

    if (skills.length >= 10) {
        message("You can add up to 10 skills.", "error");
        return;
    }

    if (skills.some(skill => skill.toLowerCase() === value.toLowerCase())) {
        message("This skill is already added.", "error");
        return;
    }

    skills.push(value);
    input.value = "";
    renderSkills();
    markDirty();
}

function renderGallery() {
    $("gallery").replaceChildren();

    gallery.forEach((photo, index) => {
        const figure = document.createElement("figure");
        figure.className = "gallery-item";

        const image = document.createElement("img");
        image.src = photo.url;
        image.alt = `Work photo ${index + 1}`;

        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "remove-photo";
        remove.textContent = "×";
        remove.setAttribute("aria-label", `Remove photo ${index + 1}`);

        remove.onclick = () => {
            gallery.splice(index, 1);
            renderGallery();
            markDirty();
        };

        figure.append(image, remove);
        $("gallery").append(figure);
    });
}

function updateCount() {
    const count = [...slots].filter(isFuture).length;
    $("selected-count").textContent =
        `${count} slot${count === 1 ? "" : "s"} selected`;
}

function renderCalendar() {
    const calendar = $("calendar");
    calendar.replaceChildren();

    const dates = Array.from({ length: 7 }, (_, index) => {
        const date = new Date(week);
        date.setDate(date.getDate() + index);
        return date;
    });

    const format = {
        day: "numeric",
        month: "short",
        year: "numeric"
    };

    const start = dates[0].toLocaleDateString("en-GB", format);
    const end = dates[6].toLocaleDateString("en-GB", format);

    $("week-label").textContent = `${start} – ${end}`;
    calendar.append(document.createElement("span"));

    dates.forEach(date => {
        const heading = document.createElement("div");
        heading.className = "day-heading";
        heading.append(
            document.createTextNode(
                date.toLocaleDateString("en-GB", {
                    weekday: "short"
                })
            )
        );

        const number = document.createElement("strong");
        number.textContent = date.getDate();
        heading.append(number);
        calendar.append(heading);
    });

    for (let hour = 9; hour < 19; hour++) {
        const time = `${String(hour).padStart(2, "0")}:00`;

        const label = document.createElement("span");
        label.className = "hour-label";
        label.textContent = time;
        calendar.append(label);

        dates.forEach(date => {
            const key = `${localDate(date)}T${time}`;
            const button = document.createElement("button");

            button.type = "button";
            button.className = "time-slot";
            button.disabled = !isFuture(key);
            button.setAttribute(
                "aria-label",
                `${localDate(date)}, ${time}–${hour + 1}:00`
            );

            const updateButton = () => {
                const selected = slots.has(key);
                button.setAttribute("aria-pressed", String(selected));
                button.textContent = selected ? time : "";
            };

            updateButton();

            button.onclick = () => {
                if (!isFuture(key)) {
                    button.disabled = true;
                    return;
                }

                if (slots.has(key)) {
                    slots.delete(key);
                } else {
                    if (slots.size >= 500) {
                        message(
                            "You can select up to 500 time slots.",
                            "error"
                        );
                        return;
                    }
                    slots.add(key);
                }

                updateButton();
                updateCount();
                markDirty();
            };

            calendar.append(button);
        });
    }

    $("previous-week").disabled = week <= monday(new Date());
    updateCount();
}

function fillProfile(data = {}) {
    clearPreviews();
    form.reset();

    ["service", "location", "description"].forEach(key => {
        $(key).value =
            typeof data[key] === "string" ? data[key] : "";
    });

    updateDescriptionCount();

    $("name").textContent =
        typeof data.name === "string" ? data.name : "";

    $("nickname").textContent =
        typeof data.nickname === "string" ? data.nickname : "";

    skills = Array.isArray(data.skills)
        ? data.skills
            .filter(value => typeof value === "string")
            .slice(0, 10)
        : [];

    gallery = Array.isArray(data.photos)
        ? data.photos
            .map(storedPhoto)
            .filter(Boolean)
            .slice(0, 6)
        : [];

    avatar = storedPhoto(data.avatar);

    const savedSlots = Array.isArray(data.availability)
        ? data.availability.filter(value =>
            typeof value === "string" &&
            /^\d{4}-\d{2}-\d{2}T\d{2}:00$/.test(value) &&
            isFuture(value)
        )
        : [];

    slots = new Set(savedSlots.slice(0, 500));
    week = monday(new Date());

    renderAvatar();
    renderSkills();
    renderGallery();
    renderCalendar();

    dirty = false;
}

async function compressPhoto(file) {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
        throw new Error("Choose a JPG, PNG or WEBP image.");
    }

    if (file.size > 5 * 1024 * 1024) {
        throw new Error("The photo must be smaller than 5 MB.");
    }

    const bitmap = await createImageBitmap(file);

    try {
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d");

        if (!context) {
            throw new Error("Could not process the photo.");
        }

        let maxSide = 600;

        while (maxSide >= 150) {
            const scale = Math.min(
                1,
                maxSide / Math.max(bitmap.width, bitmap.height)
            );

            canvas.width = Math.max(
                1,
                Math.round(bitmap.width * scale)
            );

            canvas.height = Math.max(
                1,
                Math.round(bitmap.height * scale)
            );

            context.fillStyle = "#ffffff";
            context.fillRect(
                0,
                0,
                canvas.width,
                canvas.height
            );

            context.drawImage(
                bitmap,
                0,
                0,
                canvas.width,
                canvas.height
            );

            for (const quality of [0.8, 0.6, 0.4]) {
                const url = canvas.toDataURL(
                    "image/jpeg",
                    quality
                );

                if (url.length <= 70000) return url;
            }

            maxSide = Math.floor(maxSide * 0.75);
        }

        throw new Error(
            "Could not compress this photo. Choose another."
        );
    } finally {
        bitmap.close();
    }
}

async function savePhoto(photo) {
    if (!photo) return null;

    if (photo.file) {
        photo.url = await compressPhoto(photo.file);
        photo.path = null;
        delete photo.file;
    }

    return {
        url: photo.url,
        path: photo.path ?? null
    };
}

function errorMessage(error) {
    const code = error.code || "";

    if (code.includes("permission-denied")) {
        return "Access denied. Check your Firestore rules.";
    }

    if (code.startsWith("storage/")) {
        return "Photo upload failed. Check Firebase Storage setup and rules.";
    }

    if (
        code.includes("network") ||
        code.includes("unavailable")
    ) {
        return "Connection failed. Check your internet and try again.";
    }

    return error.message || "Could not save your profile.";
}


// Public profile buttons.
function getPublicProfileUrl() {
    if (!currentUser) return null;

    return new URL(
        `public-profile.html?uid=${encodeURIComponent(currentUser.uid)}`,
        window.location.href
    ).href;
}

$("preview-profile").onclick = () => {
    const url = getPublicProfileUrl();
    if (url) window.open(url, "_blank");
};

$("share-profile").onclick = async () => {
    const url = getPublicProfileUrl();
    if (!url) return;

    const text = $("share-profile").querySelector("span");

    try {
        await navigator.clipboard.writeText(url);

        if (text) text.textContent = "Link copied!";

        setTimeout(() => {
            if (text) text.textContent = "Share profile";
        }, 1500);
    } catch {
        window.prompt("Copy your profile link:", url);
    }
};


// Save.
async function save(publish) {
    if (!currentUser || saving || fields.disabled) return;

    if ($("skill-input").value.trim()) addSkill();

    const uid = currentUser.uid;
    const generation = accountGeneration;
    const currentAvatar = avatar;
    const currentGallery = [...gallery];

    const data = {
        service: $("service").value,
        location: $("location").value.trim(),
        description: $("description").value.trim(),
        skills: [...skills],
        availability: [...slots].filter(isFuture).sort(),
        timezone
    };

    if (
        publish &&
        (
            !$("name").textContent.trim() ||
            !data.service ||
            !data.location ||
            !data.description
        )
    ) {
        message(
            "Before publishing, enter your name, service, location and description.",
            "error"
        );

        status.scrollIntoView({
            behavior: "smooth",
            block: "center"
        });

        return;
    }

    saving = true;
    fields.disabled = true;
    message("Saving profile… Please keep this page open.");

    try {
        data.avatar = await savePhoto(currentAvatar);
        data.photos = [];

        for (const photo of currentGallery) {
            data.photos.push(await savePhoto(photo));
        }

        if (generation !== accountGeneration) {
            throw new Error(
                "Your account changed. Reload the page."
            );
        }

        await api.saveProfile(uid, data, publish);

        if (generation !== accountGeneration) return;

        window.dispatchEvent(
            new CustomEvent("profile-avatar-updated", {
                detail: {
                    uid,
                    photoURL: data.avatar?.url ?? null
                }
            })
        );

        dirty = false;
        renderAvatar();
        renderGallery();

        message(
            publish
                ? "Profile published!"
                : "Draft saved. Your published profile has not changed.",
            "success"
        );
    } catch (error) {
        if (generation === accountGeneration) {
            message(errorMessage(error), "error");
            console.error("Profile save failed:", error);
        }
    } finally {
        saving = false;

        if (generation === accountGeneration && currentUser) {
            fields.disabled = false;
        }
    }
}

form.addEventListener("input", markDirty);
form.addEventListener("change", markDirty);

form.addEventListener("submit", event => {
    event.preventDefault();
    save(true);
});

$("save-draft").onclick = () => save(false);

$("add-skill").onclick = addSkill;

$("skill-input").onkeydown = event => {
    if (event.key === "Enter") {
        event.preventDefault();
        addSkill();
    }
};

$("avatar-file").onchange = event => {
    const file = event.target.files[0];

    try {
        if (file) {
            checkPhoto(file);
            avatar = newPhoto(file);
            renderAvatar();
            markDirty();
        }
    } catch (error) {
        message(error.message, "error");
    }

    event.target.value = "";
};

$("remove-avatar").onclick = () => {
    const confirmed = window.confirm(
        "Are you sure you want to remove your photo?"
    );

    if (!confirmed) {
        return;
    }

    avatar = null;
    renderAvatar();
    markDirty();
};

$("gallery-files").onchange = event => {
    const files = [...event.target.files];

    try {
        if (gallery.length + files.length > 6) {
            throw new Error(
                "You can add up to 6 work photos."
            );
        }

        files.forEach(checkPhoto);
        gallery.push(...files.map(newPhoto));
        renderGallery();
        markDirty();
    } catch (error) {
        message(error.message, "error");
    }

    event.target.value = "";
};

$("previous-week").onclick = () => {
    week.setDate(week.getDate() - 7);
    renderCalendar();
};

$("next-week").onclick = () => {
    week.setDate(week.getDate() + 7);
    renderCalendar();
};

window.addEventListener("beforeunload", event => {
    if (dirty) {
        event.preventDefault();
        event.returnValue = "";
    }
});

renderCalendar();

try {
    message("Connecting to Firebase…");
    api = await import("./profile-firebase.js");

    api.watchUser(
        async user => {
            const generation = ++accountGeneration;

            currentUser = user;
            fields.disabled = true;
            fillProfile();

            if (!user) {
                message(
                    "Sign in or register on this website first, then open profile.html again."
                );
                return;
            }

            message("Loading your profile…");

            try {
                const data = await api.loadProfile(user.uid);

                if (generation !== accountGeneration) return;

                fillProfile(
                    data || {
                        name: user.displayName || ""
                    }
                );

                if (
                    data?.timezone &&
                    data.timezone !== timezone
                ) {
                    message(
                        `This calendar was saved in ${data.timezone}. Use that device time zone to edit it.`,
                        "error"
                    );
                    return;
                }

                fields.disabled = false;
                renderCalendar();

                message(
                    data
                        ? "Your profile is ready to edit."
                        : "Welcome! Fill in your profile and save it."
                );
            } catch (error) {
                if (generation === accountGeneration) {
                    message(errorMessage(error), "error");
                    console.error(
                        "Profile load failed:",
                        error
                    );
                }
            }
        },
        error => {
            fields.disabled = true;
            message(errorMessage(error), "error");
            console.error(error);
        }
    );
} catch (error) {
    fields.disabled = true;

    message(
        "Could not load Firebase. Check profile-firebase.js, firebase.js and your connection.",
        "error"
    );

    console.error(
        "Firebase connection failed:",
        error
    );
}