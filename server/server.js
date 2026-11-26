
const express = require("express");
const cors = require("cors");
const Stripe = require("stripe");
const fs = require("node:fs");
const path = require("node:path");

const { initializeApp, cert } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

require("dotenv").config({
    path: path.join(__dirname, ".env")
});

const app = express();
const PORT = process.env.PORT || 3000;

const SECRET_KEY = process.env.STRIPE_SECRET_KEY;
const PRICE_ID = process.env.STRIPE_PRICE_ID;
const PUBLISHABLE_KEY = process.env.STRIPE_PUBLISHABLE_KEY;
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET;

if (!SECRET_KEY || !PRICE_ID || !PUBLISHABLE_KEY || !WEBHOOK_SECRET) {
    console.error("Missing Stripe configuration");
    process.exit(1);
}

if (
    !/^(sk_test_|rk_test_)/.test(SECRET_KEY) ||
    !PUBLISHABLE_KEY.startsWith("pk_test_") ||
    !WEBHOOK_SECRET.startsWith("whsec_")
) {
    console.error("Only Stripe test credentials are allowed");
    process.exit(1);
}

const stripe = new Stripe(SECRET_KEY);

const serviceAccountFiles = fs.readdirSync(__dirname).filter(
    file => file.includes("firebase-adminsdk") && file.endsWith(".json")
);

if (serviceAccountFiles.length !== 1) {
    console.error("Expected exactly one Firebase service account JSON");
    process.exit(1);
}

const serviceAccount = JSON.parse(
    fs.readFileSync(
        path.join(__dirname, serviceAccountFiles[0]),
        "utf8"
    )
);

if (serviceAccount.project_id !== "chupapka-8200c") {
    console.error("Incorrect Firebase project");
    process.exit(1);
}

const firebaseApp = initializeApp({
    credential: cert(serviceAccount)
});

const auth = getAuth(firebaseApp);
const db = getFirestore(firebaseApp);

const allowedOrigins = [
    "http://localhost:63342",
    "http://127.0.0.1:63342",
    "http://localhost:5500",
    "http://127.0.0.1:5500"
];

app.use(cors({
    origin: allowedOrigins
}));

async function syncLoopyPlusSubscription(subscriptionId, uid) {
    const subscription = await stripe.subscriptions.retrieve(
        subscriptionId
    );

    if (subscription.metadata?.firebaseUid !== uid) {
        throw new Error("Subscription owner mismatch");
    }

    const userRef = db.collection("users").doc(uid);
    const userSnapshot = await userRef.get();

    if (!userSnapshot.exists) {
        throw new Error("Firebase user profile not found");
    }

    const userData = userSnapshot.data();

    if (
        userData.stripeCustomerId &&
        userData.stripeCustomerId !== subscription.customer
    ) {
        throw new Error("Stripe customer mismatch");
    }

    const hasLoopyPrice = subscription.items.data.some(
        item => item.price.id === PRICE_ID
    );

    if (!hasLoopyPrice) {
        throw new Error("Incorrect Loopy Plus price");
    }

    const active = [
        "active",
        "trialing"
    ].includes(subscription.status);

    const cancelAt = subscription.cancel_at
        ? new Date(subscription.cancel_at * 1000)
        : null;

    await userRef.update({
        stripeCustomerId: subscription.customer,
        stripeSubscriptionId: subscription.id,
        loopyPlusActive: active,
        loopyPlusStatus: subscription.status,
        loopyPlusCancelAt: cancelAt,
        loopyPlusUpdatedAt: FieldValue.serverTimestamp()
    });

    console.log(
        "Loopy Plus subscription synchronized:",
        subscription.id,
        subscription.status,
        cancelAt ? cancelAt.toISOString() : "No cancellation"
    );

    return {
        active,
        status: subscription.status,
        cancelAt: cancelAt ? cancelAt.toISOString() : null
    };
}

app.post(
    "/api/stripe-webhook",
    express.raw({ type: "application/json" }),
    async (req, res) => {
        const signature = req.headers["stripe-signature"];

        if (!signature) {
            return res.status(400).send("Missing Stripe signature");
        }

        let event;

        try {
            event = stripe.webhooks.constructEvent(
                req.body,
                signature,
                WEBHOOK_SECRET
            );
        } catch (error) {
            console.error("Webhook signature verification failed");
            return res.status(400).send("Invalid webhook signature");
        }

        try {
            const supportedEvents = [
                "customer.subscription.created",
                "customer.subscription.updated",
                "customer.subscription.deleted",
                "invoice.paid",
                "invoice.payment_failed"
            ];

            if (!supportedEvents.includes(event.type)) {
                return res.json({ received: true });
            }

            const object = event.data.object;
            let subscriptionId = null;

            if (event.type.startsWith("customer.subscription.")) {
                subscriptionId = object.id;
            } else {
                subscriptionId =
                    object.parent?.subscription_details?.subscription ||
                    object.subscription ||
                    null;
            }

            if (!subscriptionId) {
                console.log("No subscription ID in event:", event.type);
                return res.json({ received: true });
            }

            const subscription = await stripe.subscriptions.retrieve(
                subscriptionId
            );

            const uid = subscription.metadata?.firebaseUid;

            if (!uid) {
                console.log("Subscription has no Firebase UID");
                return res.json({ received: true });
            }

            await syncLoopyPlusSubscription(subscriptionId, uid);

            return res.json({ received: true });
        } catch (error) {
            console.error(
                "Webhook processing failed:",
                error.message
            );

            return res.status(500).send("Webhook processing failed");
        }
    }
);

app.use(express.json({ limit: "20kb" }));

async function requireAuth(req, res, next) {
    const authorization = req.headers.authorization || "";

    if (!authorization.startsWith("Bearer ")) {
        return res.status(401).json({
            status: "error",
            message: "Authentication required"
        });
    }

    try {
        req.user = await auth.verifyIdToken(
            authorization.slice(7),
            true
        );

        next();
    } catch {
        return res.status(401).json({
            status: "error",
            message: "Invalid authentication token"
        });
    }
}

app.get("/api/health", (req, res) => {
    res.json({
        status: "ok",
        message: "Loopy Plus server is running",
        firebase: "initialized"
    });
});

app.get("/api/stripe-config", (req, res) => {
    res.json({
        publishableKey: PUBLISHABLE_KEY
    });
});

app.get("/api/stripe-check", async (req, res) => {
    try {
        const price = await stripe.prices.retrieve(PRICE_ID);

        if (
            !price.active ||
            price.currency !== "eur" ||
            price.unit_amount !== 479 ||
            price.recurring?.interval !== "month"
        ) {
            return res.status(500).json({
                status: "error",
                message: "Incorrect Loopy Plus price"
            });
        }

        return res.json({
            status: "ok",
            product: "Loopy Plus",
            amount: 4.79,
            currency: "EUR",
            interval: "month"
        });
    } catch {
        return res.status(500).json({
            status: "error",
            message: "Stripe check failed"
        });
    }
});

app.get("/api/me", requireAuth, async (req, res) => {
    try {
        const snapshot = await db.collection("users")
            .doc(req.user.uid)
            .get();

        const data = snapshot.data();

        return res.json({
            status: "ok",
            uid: req.user.uid,
            email: req.user.email || null,
            profileExists: snapshot.exists,
            loopyPlusActive: data?.loopyPlusActive === true,
            loopyPlusStatus: data?.loopyPlusStatus || null,
            loopyPlusCancelAt:
                data?.loopyPlusCancelAt?.toDate?.()?.toISOString() || null
        });
    } catch {
        return res.status(500).json({
            status: "error",
            message: "Could not load profile"
        });
    }
});

async function findExistingSubscription(customerId) {
    const statuses = [
        "active",
        "trialing",
        "past_due",
        "unpaid",
        "incomplete",
        "paused"
    ];

    for await (const subscription of stripe.subscriptions.list({
        customer: customerId,
        status: "all",
        limit: 100
    })) {
        if (
            statuses.includes(subscription.status) &&
            subscription.items.data.some(
                item => item.price.id === PRICE_ID
            )
        ) {
            return subscription;
        }
    }

    return null;
}

app.post("/api/create-subscription", requireAuth, async (req, res) => {
    try {
        const uid = req.user.uid;
        const email = req.user.email;

        if (!email || !req.user.email_verified) {
            return res.status(403).json({
                status: "error",
                message: "Verified email is required"
            });
        }

        const userRef = db.collection("users").doc(uid);
        const userSnapshot = await userRef.get();

        if (!userSnapshot.exists) {
            return res.status(404).json({
                status: "error",
                message: "Loopy profile not found"
            });
        }

        const userData = userSnapshot.data();
        let customerId = userData.stripeCustomerId;

        if (customerId) {
            const customer = await stripe.customers.retrieve(customerId);

            if (
                customer.deleted ||
                customer.metadata?.firebaseUid !== uid
            ) {
                return res.status(409).json({
                    status: "error",
                    message: "Stripe customer verification failed"
                });
            }
        } else {
            const customer = await stripe.customers.create({
                email,
                metadata: {
                    firebaseUid: uid
                }
            }, {
                idempotencyKey: `loopy-customer-${uid}`
            });

            customerId = customer.id;

            await userRef.update({
                stripeCustomerId: customerId
            });
        }

        const existing = await findExistingSubscription(customerId);

        if (existing) {
            if (existing.status === "incomplete") {
                const subscription = await stripe.subscriptions.retrieve(
                    existing.id,
                    {
                        expand: [
                            "latest_invoice.confirmation_secret"
                        ]
                    }
                );

                const clientSecret =
                    subscription.latest_invoice?.confirmation_secret?.client_secret;

                if (clientSecret) {
                    return res.json({
                        status: "ok",
                        subscriptionId: subscription.id,
                        clientSecret,
                        resumed: true
                    });
                }

                return res.status(409).json({
                    status: "error",
                    message: "Existing payment cannot be resumed"
                });
            }

            return res.status(409).json({
                status: "error",
                message: "A Loopy Plus subscription already exists"
            });
        }

        const subscription = await stripe.subscriptions.create({
            customer: customerId,
            items: [
                {
                    price: PRICE_ID
                }
            ],
            payment_behavior: "default_incomplete",
            payment_settings: {
                save_default_payment_method: "on_subscription",
                payment_method_types: ["card"]
            },
            expand: [
                "latest_invoice.confirmation_secret"
            ],
            metadata: {
                firebaseUid: uid
            }
        });

        const clientSecret =
            subscription.latest_invoice?.confirmation_secret?.client_secret;

        if (!clientSecret) {
            return res.status(500).json({
                status: "error",
                message: "Payment confirmation unavailable"
            });
        }

        return res.json({
            status: "ok",
            subscriptionId: subscription.id,
            clientSecret,
            resumed: false
        });
    } catch (error) {
        console.error(
            "Subscription creation failed:",
            error.type || error.message
        );

        return res.status(500).json({
            status: "error",
            message: "Could not create subscription"
        });
    }
});

app.post("/api/sync-subscription", requireAuth, async (req, res) => {
    try {
        const uid = req.user.uid;

        const userSnapshot = await db.collection("users")
            .doc(uid)
            .get();

        if (!userSnapshot.exists) {
            return res.status(404).json({
                status: "error",
                message: "Loopy profile not found"
            });
        }

        const userData = userSnapshot.data();
        const customerId = userData.stripeCustomerId;

        if (!customerId) {
            return res.status(404).json({
                status: "error",
                message: "Stripe customer not found"
            });
        }

        const customer = await stripe.customers.retrieve(customerId);

        if (
            customer.deleted ||
            customer.metadata?.firebaseUid !== uid
        ) {
            return res.status(403).json({
                status: "error",
                message: "Stripe customer verification failed"
            });
        }

        const subscription = await findExistingSubscription(customerId);

        if (!subscription) {
            return res.status(404).json({
                status: "error",
                message: "No current Loopy Plus subscription found"
            });
        }

        const result = await syncLoopyPlusSubscription(
            subscription.id,
            uid
        );

        return res.json({
            status: "ok",
            subscription: result
        });
    } catch (error) {
        console.error(
            "Subscription synchronization failed:",
            error.message
        );

        return res.status(500).json({
            status: "error",
            message: "Could not synchronize subscription"
        });
    }
});

app.post("/api/create-portal-session", requireAuth, async (req, res) => {
    try {
        const uid = req.user.uid;

        const userSnapshot = await db.collection("users")
            .doc(uid)
            .get();

        if (!userSnapshot.exists) {
            return res.status(404).json({
                status: "error",
                message: "Loopy profile not found"
            });
        }

        const userData = userSnapshot.data();
        const customerId = userData.stripeCustomerId;

        if (!customerId || typeof customerId !== "string") {
            return res.status(404).json({
                status: "error",
                message: "Stripe customer not found"
            });
        }

        const customer = await stripe.customers.retrieve(customerId);

        if (
            customer.deleted ||
            customer.metadata?.firebaseUid !== uid
        ) {
            return res.status(403).json({
                status: "error",
                message: "Stripe customer verification failed"
            });
        }

        const origin = req.headers.origin;

        if (!origin || !allowedOrigins.includes(origin)) {
            return res.status(403).json({
                status: "error",
                message: "Unrecognized website origin"
            });
        }

        const returnUrl = "http://localhost:5500/pages/settings.html";

        const session = await stripe.billingPortal.sessions.create({
            customer: customerId,
            return_url: returnUrl
        });

        return res.json({
            status: "ok",
            url: session.url
        });
    } catch (error) {
        console.error(
            "Customer portal failed:",
            error.type || error.message
        );

        return res.status(500).json({
            status: "error",
            message: "Could not open subscription management"
        });
    }
});

app.listen(PORT, () => {
    console.log(
        `Loopy Plus server running on http://localhost:${PORT}`
    );
    console.log("Firebase Admin SDK initialized");
    console.log("Stripe webhook endpoint ready");
    console.log("Stripe Customer Portal endpoint ready");
    console.log("Stripe subscription synchronization endpoint ready");
});
