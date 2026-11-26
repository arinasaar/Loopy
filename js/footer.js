const footerScript = document.currentScript;
const footerBaseUrl = new URL("../", footerScript.src);

let footerLoading = false;
let footerError = null;

/**
 * Adds the footer stylesheet once.
 */
function loadFooterStyles() {
    const href = new URL("css/footer.css", footerBaseUrl).href;

    const alreadyLoaded = Array.from(
        document.querySelectorAll('link[rel="stylesheet"]')
    ).some((link) => link.href === href);

    if (alreadyLoaded) {
        return;
    }

    const stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href = href;

    document.head.appendChild(stylesheet);
}

/**
 * Resolves footer links and images relative to the project root.
 */
function resolveFooterPaths(fragment) {
    fragment.querySelectorAll("[href], [src]").forEach((element) => {
        for (const attribute of ["href", "src"]) {
            const value = element.getAttribute(attribute);

            if (value && !value.startsWith("#")) {
                element.setAttribute(
                    attribute,
                    new URL(value, footerBaseUrl).href
                );
            }
        }
    });
}

/**
 * Displays a retry button when the footer cannot be loaded.
 */
function showFooterError() {
    if (!footerError) {
        footerError = document.createElement("div");
        footerError.className = "footer-load-error";

        const message = document.createElement("p");
        message.setAttribute("role", "status");
        message.textContent = "Could not load the footer.";

        const retryButton = document.createElement("button");
        retryButton.type = "button";
        retryButton.textContent = "Try again";

        retryButton.addEventListener("click", () => {
            void loadFooter();
        });

        footerError.append(message, retryButton);
        document.body.appendChild(footerError);
    }

    footerError.hidden = false;
}

/**
 * Loads the shared footer and allows retrying failed requests.
 */
async function loadFooter() {
    if (footerLoading || document.querySelector(".site-footer")) {
        return;
    }

    footerLoading = true;

    if (footerError) {
        footerError.hidden = true;
    }

    try {
        loadFooterStyles();

        const response = await fetch(
            new URL("components/footer.html", footerBaseUrl)
        );

        if (!response.ok) {
            throw new Error(
                `Could not load footer: ${response.status}`
            );
        }

        const template = document.createElement("template");
        template.innerHTML = await response.text();

        if (!template.content.querySelector(".site-footer")) {
            throw new Error("Footer markup is missing .site-footer.");
        }

        resolveFooterPaths(template.content);
        document.body.appendChild(template.content);

        footerError?.remove();
        footerError = null;
    } catch (error) {
        console.error("Footer loading failed:", error);
        showFooterError();
    } finally {
        footerLoading = false;
    }
}

void loadFooter();