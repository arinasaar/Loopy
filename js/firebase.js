import {
    initializeApp,
    getApps,
    getApp
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-app.js";

import {
    getAuth
} from "https://www.gstatic.com/firebasejs/13.1.0/firebase-auth.js";

export const firebaseConfig = {
    apiKey: "AIzaSyAcipNpOyc38EigQrZVa6eizDEu8iulbJQ",
    authDomain: "chupapka-8200c.firebaseapp.com",
    projectId: "chupapka-8200c",
    storageBucket: "chupapka-8200c.firebasestorage.app",
    messagingSenderId: "434683350854",
    appId: "1:434683350854:web:e987acd4199cd8cc381f47"
};

export const app = getApps().length
    ? getApp()
    : initializeApp(firebaseConfig);

export const auth = getAuth(app);

auth.languageCode = "en";