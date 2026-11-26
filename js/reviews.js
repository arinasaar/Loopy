import { app, auth } from "./firebase.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js";
import {
    collection, doc, getDoc, getFirestore, onSnapshot,
    orderBy, query, serverTimestamp, setDoc
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-firestore.js";

const db = getFirestore(app);
const section = document.getElementById("profile-reviews");
const summary = section.querySelector("#review-summary");
const list = section.querySelector("#review-list");
const publicView = section.dataset.view === "public";
const publicUid = new URLSearchParams(location.search).get("uid");
const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" });
let cleanup = () => {};

function element(tag, value) {
    const node = document.createElement(tag);
    node.textContent = value;
    return node;
}

function renderReviews(rows) {
    const fragment = document.createDocumentFragment();
    let total = 0;
    for (const row of rows) {
        const { rating, nickname, text, updatedAt } = row.data({ serverTimestamps: "estimate" });
        total += rating;

        const item = document.createElement("li");
        const header = document.createElement("div");
        header.className = "review-byline";
        header.append(element("strong", nickname ? "@" + nickname : "Loopy member"));

        const stars = element("span", "★".repeat(rating) + "☆".repeat(5 - rating));
        stars.className = "review-score";
        stars.setAttribute("role", "img");
        stars.setAttribute("aria-label", rating + " out of 5 stars");
        header.append(stars);

        if (updatedAt) {
            const date = updatedAt.toDate();
            const time = element("time", dateFormat.format(date));
            time.dateTime = date.toISOString();
            header.append(time);
        }

        item.append(header, element("p", text));
        fragment.append(item);
    }
    list.replaceChildren(fragment);
    const count = rows.length;
    summary.textContent = count
        ? (total / count).toFixed(1) + " / 5 · " + count + (count === 1 ? " review" : " reviews")
        : "No reviews yet.";
}

async function authorNickname(uid) {
    const profile = await getDoc(doc(db, "users", uid));
    const nickname = profile.data()?.nickname;
    if (typeof nickname !== "string" || !/^[a-z0-9_]{3,20}$/.test(nickname)) return "";

    const reservation = await getDoc(doc(db, "nicknames", nickname));
    return reservation.data()?.uid === uid ? nickname : "";
}

function showForUser(user) {
    cleanup();
    const session = new AbortController();
    const { signal } = session;
    const signedIn = Boolean(user && !user.isAnonymous);
    const targetUid = publicView ? publicUid : (signedIn ? user.uid : null);
    const canReview = publicView && signedIn && user.uid !== targetUid;
    let unsubscribe = () => {};
    let myReview;
    let ready = false;

    cleanup = () => {
        session.abort();
        unsubscribe();
    };
    list.replaceChildren();
    section.hidden = !targetUid || targetUid.includes("/");
    if (section.hidden) return;
    summary.textContent = "Loading reviews…";

    const reviews = collection(db, "publishedProfiles", targetUid, "reviews");
    const open = section.querySelector("#review-open");
    const form = section.querySelector("#review-form");
    const feedback = section.querySelector("#review-feedback");

    if (publicView) {
        const fields = form.querySelector("fieldset");
        const comment = form.elements.namedItem("text");
        const ratings = form.elements.namedItem("rating");

        function closeForm() {
            form.hidden = true;
            form.reset();
            open.setAttribute("aria-expanded", "false");
        }

        closeForm();
        fields.disabled = false;
        open.hidden = true;
        open.disabled = false;
        feedback.textContent = "";
        section.querySelector("#review-login").hidden = signedIn;

        open.addEventListener("click", () => {
            if (!form.hidden) {
                closeForm();
                return;
            }
            form.reset();
            if (myReview) ratings.value = String(myReview.rating);
            comment.value = myReview?.text || "";
            feedback.textContent = "";
            form.hidden = false;
            open.setAttribute("aria-expanded", "true");
            const selected = form.querySelector("input:checked") || form.querySelector("input");
            selected.focus();
        }, { signal });

        section.querySelector("#review-cancel").addEventListener("click", () => {
            closeForm();
            feedback.textContent = "";
            open.focus();
        }, { signal });

        form.addEventListener("submit", async (event) => {
            event.preventDefault();
            if (!canReview || !ready || fields.disabled || user.uid !== auth.currentUser?.uid) return;
            const text = comment.value.trim();
            const rating = Number(ratings.value);
            if (!text || text.length > 1000 || !Number.isInteger(rating) || rating < 1 || rating > 5) {
                feedback.textContent = "Choose 1–5 stars and write a review (up to 1,000 characters).";
                return;
            }

            fields.disabled = true;
            open.disabled = true;
            feedback.textContent = "Saving review…";
            try {
                const nickname = await authorNickname(user.uid);
                if (signal.aborted || auth.currentUser?.uid !== user.uid) return;
                await setDoc(doc(reviews, user.uid), { nickname, rating, text, updatedAt: serverTimestamp() });
                if (signal.aborted) return;
                closeForm();
                feedback.textContent = "Your review has been saved.";
            } catch (error) {
                if (signal.aborted) return;
                feedback.textContent = "Could not save your review. Please try again.";
                console.error("Review write failed", error);
            } finally {
                if (!signal.aborted) {
                    fields.disabled = false;
                    open.disabled = false;
                    if (form.hidden) open.focus();
                }
            }
        }, { signal });
    }

    unsubscribe = onSnapshot(query(reviews, orderBy("updatedAt", "desc")), (snapshot) => {
        if (signal.aborted) return;
        renderReviews(snapshot.docs);
        ready = true;
        if (publicView) {
            myReview = snapshot.docs.find(row => row.id === user?.uid)?.data();
            open.textContent = myReview ? "Edit your review" : "Add your review";
            open.hidden = !canReview;
        }
    }, (error) => {
        if (signal.aborted) return;
        ready = false;
        list.replaceChildren();
        summary.textContent = "Could not load reviews. Refresh the page to try again.";
        if (publicView) {
            open.hidden = true;
            form.hidden = true;
        }
        console.error("Review subscription failed", error);
    });
}

onAuthStateChanged(auth, showForUser, (error) => {
    cleanup();
    list.replaceChildren();
    section.hidden = !publicView;
    if (publicView) {
        section.querySelector("#review-open").hidden = true;
        section.querySelector("#review-form").hidden = true;
        summary.textContent = "Could not check your account. Refresh the page to try again.";
    }
    console.error("Review sign-in check failed", error);
});
