const host = document.querySelector("loopy-reviews");

if (host) {
    start(host).catch((error) => {
        console.error("Community reviews:", error);

        const status = host.querySelector('[role="status"]');

        if (status) {
            status.textContent = error.status
                ? "Could not load community reviews (HTTP " + error.status + ")."
                : "Could not load community reviews. Please refresh the page.";
        }
    });
}

async function start(host) {
    const root = host.attachShadow({ mode: "open" });

    root.innerHTML = `
        <link rel="stylesheet" href="./css/community-reviews.css">

        <section>
            <h2>What do people say about<br>Loopy community?</h2>
            <slot></slot>
            <div class="view">
                <ul aria-label="Featured reviews"></ul>
            </div>
        </section>
    `;

    const view = root.querySelector(".view");
    const group = root.querySelector("ul");
    const status = host.querySelector('[role="status"]');

    const { app } = await import("./firebase.js");
    const { projectId, apiKey } = app.options;

    const base = "https://firestore.googleapis.com/v1/projects/" +
        encodeURIComponent(projectId) +
        "/databases/(default)/documents/publishedProfiles";

    async function read(path, params, body) {
        const url = new URL(base + path);
        url.search = new URLSearchParams(params);
        url.searchParams.set("key", apiKey);

        const options = body ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
        } : {};

        const response = await fetch(url, options);

        if (!response.ok) {
            const error = new Error("Firestore HTTP " + response.status);
            error.status = response.status;
            throw error;
        }

        return response.json();
    }

    // Получаем имена и аватары опубликованных профилей.
    const people = new Map();
    let token;

    do {
        const params = new URLSearchParams({ pageSize: "100" });

        for (const field of ["name", "nickname", "avatar.url"]) {
            params.append("mask.fieldPaths", field);
        }

        if (token) {
            params.set("pageToken", token);
        }

        const page = await read("", params);

        for (const profile of page.documents || []) {
            const uid = profile.name.split("/").pop();
            people.set(uid, profile.fields || {});
        }

        token = page.nextPageToken;
    } while (token);

    // Читаем отзывы из publishedProfiles/{uid}/reviews.
    const top = [];
    const ids = people.keys();
    let readError;

    const body = {
        structuredQuery: {
            from: [{ collectionId: "reviews" }],
            where: {
                fieldFilter: {
                    field: { fieldPath: "rating" },
                    op: "GREATER_THAN_OR_EQUAL",
                    value: { doubleValue: 4.7 }
                }
            }
        }
    };

    async function collect() {
        for (const uid of ids) {
            let rows;

            try {
                rows = await read(
                    "/" + encodeURIComponent(uid) + ":runQuery",
                    {},
                    body
                );
            } catch (error) {
                if (error.status === 403 || error.status === 404) {
                    readError = error;
                    continue;
                }

                throw error;
            }

            for (const { document: reviewDoc } of rows) {
                if (!reviewDoc) continue;

                const fields = reviewDoc.fields;

                const score = Number(
                    fields.rating?.integerValue ?? fields.rating?.doubleValue
                );

                const text = (fields.text?.stringValue || "")
                    .trim()
                    .replace(/\s+/gu, " ");

                if (!(score >= 4.7 && score <= 5) || !text) continue;

                const authorUid = reviewDoc.name.split("/").pop();
                const author = people.get(authorUid);
                const nickname = author?.nickname?.stringValue ||
                    fields.nickname?.stringValue;

                top.push({
                    id: reviewDoc.name,
                    uid,
                    score,
                    text,
                    length: Array.from(text).length,
                    author: author?.name?.stringValue ||
                        (nickname ? "@" + nickname : "Loopy member"),
                    photo: author?.avatar?.mapValue?.fields?.url?.stringValue,
                    provider: people.get(uid).name?.stringValue || "Loopy member"
                });
            }

            // Выше оценка — раньше в ленте.
            // При одинаковой оценке раньше идёт более длинный отзыв.
            top.sort((a, b) =>
                b.score - a.score ||
                b.length - a.length ||
                a.id.localeCompare(b.id)
            );

            if (top.length > 12) top.length = 12;
        }
    }

    await Promise.all(
        Array.from({ length: Math.min(4, people.size) }, collect)
    );

    if (!top.length && readError) throw readError;

    if (!top.length) {
        if (status) status.textContent = "No featured reviews yet.";
        return;
    }

    for (const review of top) {
        const card = document.createElement("li");

        card.innerHTML = `
            <span class="avatar" aria-hidden="true"></span>
            <div>
                <strong></strong>
                <a></a>
                <p class="quote"></p>
                <span class="stars"></span>
            </div>
        `;

        const avatar = card.querySelector(".avatar");
        const firstLetter = Array.from(review.author.replace(/^@/, ""))[0];
        avatar.textContent = firstLetter?.toUpperCase() || "L";

        const photo = review.photo || "";

        if (
            photo.startsWith("https://") ||
            photo.startsWith("data:image/jpeg;base64,")
        ) {
            avatar.style.setProperty("--photo", "url(" + JSON.stringify(photo) + ")");
        }

        card.querySelector("strong").textContent = review.author;
        card.querySelector(".quote").textContent = review.text;

        const link = card.querySelector("a");
        link.href = "./pages/public-profile.html?uid=" +
            encodeURIComponent(review.uid) + "#profile-reviews";
        link.textContent = "Review for " + review.provider;

        const stars = card.querySelector(".stars");
        stars.textContent = "★".repeat(Math.round(review.score)) +
            " · " + review.score + "/5";

        group.append(card);
    }

    runTicker(view, group);

    if (status) status.hidden = true;
}

function runTicker(view, group) {
    const motion = matchMedia("(prefers-reduced-motion: reduce)");

    let width = 0;
    let phase = 0;
    let frame = 0;
    let previous = null;
    let inView = false;
    let touching = false;
    let resumeTimer = 0;

    function move(now) {
        if (previous !== null) {
            const elapsed = Math.min(now - previous, 80) / 1000;
            phase = (phase + 38 * elapsed) % width;
            view.scrollLeft = width + phase;
        }

        previous = now;
        frame = requestAnimationFrame(move);
    }

    function sync() {
        cancelAnimationFrame(frame);
        previous = null;

        if (
            !width ||
            !inView ||
            document.hidden ||
            motion.matches ||
            touching ||
            resumeTimer ||
            view.querySelector("a:focus-visible")
        ) {
            return;
        }

        phase = view.scrollLeft % width;
        frame = requestAnimationFrame(move);
    }

    function copy() {
        const clone = group.cloneNode(true);
        clone.setAttribute("aria-hidden", "true");

        for (const link of clone.querySelectorAll("a")) {
            link.tabIndex = -1;
        }

        return clone;
    }

    view.prepend(copy());

    function fit() {
        const fraction = width ? (view.scrollLeft % width) / width : 0;
        width = group.getBoundingClientRect().width;

        if (width > 0) {
            const count = 2 + Math.ceil(view.clientWidth / width);

            while (view.children.length < count) {
                view.append(copy());
            }

            while (view.children.length > count) {
                view.lastElementChild.remove();
            }

            view.scrollLeft = width * (1 + fraction);
        }

        sync();
    }

    function settle() {
        clearTimeout(resumeTimer);

        resumeTimer = setTimeout(() => {
            resumeTimer = 0;
            sync();
        }, 220);

        sync();
    }

    function release() {
        if (touching) {
            touching = false;
            settle();
        }
    }

    view.addEventListener("pointerdown", () => {
        touching = true;
        sync();
    });

    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("blur", release);

    view.addEventListener("wheel", settle, { passive: true });

    view.addEventListener("scroll", () => {
        if (resumeTimer) settle();
    }, { passive: true });

    view.addEventListener("focusin", sync);
    view.addEventListener("focusout", () => queueMicrotask(sync));
    document.addEventListener("visibilitychange", sync);
    motion.addEventListener("change", sync);

    new IntersectionObserver(([entry]) => {
        inView = entry.isIntersecting;
        sync();
    }).observe(view);

    const observer = new ResizeObserver(fit);
    observer.observe(view);
    observer.observe(group);

    fit();
}