const status = document.getElementById("profile-status");
const params = new URLSearchParams(window.location.search);
const uid = params.get("uid");
const nickname = params.get("nickname") || "";
const hasNickname = /^[a-z0-9_]{3,20}$/i.test(nickname);

if (status) {
    const chatLink = document.createElement("a");
    chatLink.className = "profile-chat-link";
    chatLink.textContent = "Send message";

    const chatURL = new URL("chat.html", window.location.href);

if (uid && hasNickname) {
    chatURL.searchParams.set("recipient", uid);
    chatURL.searchParams.set("nickname", nickname);
}

chatLink.href = chatURL.href;
    function updateCard() {
        // Read the status text separately from the link label.
        const message = [...status.childNodes]
            .filter((node) => node !== chatLink)
            .map((node) => node.textContent)
            .join("")
            .trim();

        const unpublished = message === "This profile is not published.";
        status.classList.toggle("unpublished-card", unpublished);

        if (!unpublished) {
            chatLink.remove();
            return;
        }

status.dataset.name = hasNickname ? nickname : "Loopy profile";        status.dataset.initial = hasNickname ? nickname[0].toUpperCase() : "L";

if (uid && hasNickname && !status.contains(chatLink)) {
            status.append(chatLink);
        }
    }

    updateCard();

    const observer = new MutationObserver(updateCard);
    observer.observe(status, {
        childList: true,
        characterData: true,
        subtree: true
    });
}