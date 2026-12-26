/* =========================================================
   JIBAD SHARED ON-CHAIN WALLET
   Wallet creation, recovery, PIN unlock and local encryption
   ========================================================= */

(function () {
    "use strict";

    const SUPABASE_URL = "https://neqsgepqbgbmznxwbvlo.supabase.co";

    const SUPABASE_KEY =
        "sb_publishable_XQe8H9MPxT7H1WpOfmh9vQ_FI6xUCrv";

    const STORAGE_PREFIX = "jibad_wallet_v1_";

    let supabaseClient;
    let currentUser;
    let unlockedWallet = null;

    const encoder = new TextEncoder();
    const decoder = new TextDecoder();

    function showMessage(element, message, error = false) {
        element.textContent = message;
        element.style.color = error ? "#dc2626" : "#15803d";
    }

    function normalizePhrase(phrase) {
        return phrase.trim().toLowerCase().replace(/\s+/g, " ");
    }

    function walletStorageKey() {
        return STORAGE_PREFIX + currentUser.id;
    }

    function getStoredWallet() {
        const saved = localStorage.getItem(walletStorageKey());

        if (!saved) return null;

        try {
            return JSON.parse(saved);
        } catch {
            return null;
        }
    }

    function saveWallet(walletData) {
        localStorage.setItem(
            walletStorageKey(),
            JSON.stringify(walletData)
        );
    }

    async function deriveEncryptionKey(pin, salt) {
        const pinKey = await crypto.subtle.importKey(
            "raw",
            encoder.encode(pin),
            "PBKDF2",
            false,
            ["deriveKey"]
        );

        return crypto.subtle.deriveKey(
            {
                name: "PBKDF2",
                salt: salt,
                iterations: 310000,
                hash: "SHA-256"
            },
            pinKey,
            {
                name: "AES-GCM",
                length: 256
            },
            false,
            ["encrypt", "decrypt"]
        );
    }

    function randomBytes(length) {
        return crypto.getRandomValues(new Uint8Array(length));
    }

    function toBase64(bytes) {
        let binary = "";

        bytes.forEach(byte => {
            binary += String.fromCharCode(byte);
        });

        return btoa(binary);
    }

    function fromBase64(value) {
        const binary = atob(value);

        return Uint8Array.from(
            binary,
            character => character.charCodeAt(0)
        );
    }

    async function encryptPrivateKey(privateKey, pin) {
        const salt = randomBytes(16);
        const iv = randomBytes(12);

        const key = await deriveEncryptionKey(pin, salt);

        const encrypted = await crypto.subtle.encrypt(
            {
                name: "AES-GCM",
                iv: iv
            },
            key,
            encoder.encode(privateKey)
        );

        return {
            version: 1,
            address: unlockedWallet.address,
            salt: toBase64(salt),
            iv: toBase64(iv),
            encryptedPrivateKey: toBase64(
                new Uint8Array(encrypted)
            ),
            createdAt: new Date().toISOString()
        };
    }

    async function decryptPrivateKey(record, pin) {
        const salt = fromBase64(record.salt);
        const iv = fromBase64(record.iv);
        const encrypted = fromBase64(
            record.encryptedPrivateKey
        );

        const key = await deriveEncryptionKey(pin, salt);

        const decrypted = await crypto.subtle.decrypt(
            {
                name: "AES-GCM",
                iv: iv
            },
            key,
            encrypted
        );

        return decoder.decode(decrypted);
    }

    function createOverlay() {
        const overlay = document.createElement("div");

        overlay.id = "jibadWalletOverlay";

        overlay.innerHTML = `
            <style>
                #jibadWalletOverlay {
                    position: fixed;
                    inset: 0;
                    z-index: 999999;
                    background: #f3faf5;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    padding: 18px;
                    overflow-y: auto;
                    font-family: Arial, sans-serif;
                }

                #jibadWalletOverlay * {
                    box-sizing: border-box;
                }

                .jw-card {
                    width: 100%;
                    max-width: 440px;
                    background: white;
                    padding: 25px;
                    border-radius: 22px;
                    box-shadow: 0 12px 40px rgba(0,0,0,.08);
                }

                .jw-logo {
                    color: #15803d;
                    font-size: 25px;
                    font-weight: 900;
                    margin-bottom: 8px;
                }

                .jw-title {
                    color: #18382a;
                    font-size: 23px;
                    font-weight: 800;
                    margin: 12px 0;
                }

                .jw-text {
                    color: #64748b;
                    font-size: 14px;
                    line-height: 1.6;
                    margin-bottom: 18px;
                }

                .jw-input {
                    width: 100%;
                    padding: 14px;
                    border: 1px solid #d7e5da;
                    border-radius: 12px;
                    margin: 8px 0 14px;
                    font-size: 15px;
                    outline: none;
                }

                .jw-input:focus {
                    border-color: #15803d;
                }

                .jw-button {
                    width: 100%;
                    padding: 15px;
                    border: none;
                    border-radius: 12px;
                    background: #15803d;
                    color: white;
                    font-size: 15px;
                    font-weight: 800;
                    cursor: pointer;
                    margin-top: 10px;
                }

                .jw-button:disabled {
                    opacity: .5;
                    cursor: not-allowed;
                }

                .jw-secondary {
                    background: #e8f5eb;
                    color: #166534;
                }

                .jw-phrase {
                    background: #f0fdf4;
                    border: 1px solid #bbf7d0;
                    border-radius: 13px;
                    padding: 15px;
                    line-height: 2;
                    color: #14532d;
                    font-weight: 700;
                    word-spacing: 5px;
                    margin: 15px 0;
                    overflow-wrap: anywhere;
                }

                .jw-warning {
                    padding: 13px;
                    background: #fff7ed;
                    border-radius: 12px;
                    color: #9a3412;
                    font-size: 13px;
                    line-height: 1.5;
                    margin: 15px 0;
                }

                .jw-message {
                    font-size: 13px;
                    margin-top: 13px;
                    min-height: 18px;
                    line-height: 1.5;
                }

                .jw-link {
                    display: block;
                    text-align: center;
                    color: #15803d;
                    font-size: 14px;
                    margin-top: 18px;
                    cursor: pointer;
                    text-decoration: underline;
                }

                .jw-check {
                    display: flex;
                    align-items: flex-start;
                    gap: 9px;
                    font-size: 13px;
                    color: #475569;
                    line-height: 1.5;
                    margin: 15px 0;
                }

                .jw-check input {
                    margin-top: 3px;
                }

                .jw-hidden {
                    display: none !important;
                }
            </style>

            <div class="jw-card">

                <div class="jw-logo">JIBAD</div>

                <div id="jwContent"></div>

            </div>
        `;

        document.body.appendChild(overlay);

        return {
            overlay,
            content: overlay.querySelector("#jwContent")
        };
    }

    function render(content, html) {
        content.innerHTML = html;
    }

    function showWelcome(content, storedWallet) {
        if (storedWallet) {
            render(content, `
                <div class="jw-title">Welcome back</div>

                <div class="jw-text">
                    Your JIBAD wallet already exists on this device.
                    Enter your PIN to unlock it.
                </div>

                <label>8-digit wallet PIN</label>

                <input
                    class="jw-input"
                    id="jwPin"
                    type="password"
                    inputmode="numeric"
                    maxlength="8"
                    placeholder="Enter your 8-digit PIN"
                >

                <button class="jw-button" id="jwUnlock">
                    Unlock Wallet
                </button>

                <div class="jw-message" id="jwMessage"></div>

                <span class="jw-link" id="jwRestore">
                    Restore wallet with recovery phrase
                </span>
            `);

            document.getElementById("jwUnlock")
                .addEventListener("click", () => unlock(content));

            document.getElementById("jwRestore")
                .addEventListener("click", () => showRestore(content));

            document.getElementById("jwPin")
                .addEventListener("keydown", event => {
                    if (event.key === "Enter") unlock(content);
                });

        } else {
            render(content, `
                <div class="jw-title">Create your JIBAD Wallet</div>

                <div class="jw-text">
                    Create your personal multi-chain wallet.
                    You will receive a 12-word recovery phrase.
                    Keep it safe because it is the key to recovering
                    your wallet.
                </div>

                <div class="jw-warning">
                    JIBAD will not store your recovery phrase or
                    private key on its servers. Never share your
                    recovery phrase or PIN with anyone.
                </div>

                <button class="jw-button" id="jwCreate">
                    Create New Wallet
                </button>

                <button class="jw-button jw-secondary" id="jwRestore">
                    Restore Existing Wallet
                </button>

                <div class="jw-message" id="jwMessage"></div>
            `);

            document.getElementById("jwCreate")
                .addEventListener("click", () => showNewWallet(content));

            document.getElementById("jwRestore")
                .addEventListener("click", () => showRestore(content));
        }
    }

    function showNewWallet(content) {
        try {
            const wallet = ethers.Wallet.createRandom();

            if (!wallet.mnemonic || !wallet.mnemonic.phrase) {
                throw new Error("Could not generate recovery phrase.");
            }

            const phrase = wallet.mnemonic.phrase;

            render(content, `
                <div class="jw-title">Your Recovery Phrase</div>

                <div class="jw-text">
                    Write down these 12 words in the correct order.
                    You will need them if you lose access to this device.
                </div>

                <div class="jw-phrase" id="jwPhrase"></div>

                <div class="jw-warning">
                    IMPORTANT: Anyone with these 12 words can control
                    your wallet. Do not screenshot, share, or send
                    this phrase to anybody.
                </div>

                <label class="jw-check">
                    <input type="checkbox" id="jwSaved">
                    <span>
                        I have safely written down my 12-word
                        recovery phrase.
                    </span>
                </label>

                <button class="jw-button" id="jwContinue" disabled>
                    Continue
                </button>

                <div class="jw-message" id="jwMessage"></div>
            `);

            const phraseBox = document.getElementById("jwPhrase");

            phrase.split(" ").forEach((word, index) => {
                const item = document.createElement("span");
                item.textContent = `${index + 1}. ${word}  `;
                phraseBox.appendChild(item);
            });

            const checkbox = document.getElementById("jwSaved");
            const continueButton = document.getElementById("jwContinue");

            checkbox.addEventListener("change", () => {
                continueButton.disabled = !checkbox.checked;
            });

            continueButton.addEventListener("click", () => {
                showPhraseConfirmation(content, phrase);
            });

        } catch (error) {
            render(content, `
                <div class="jw-title">Wallet creation failed</div>
                <div class="jw-text">
                    ${escapeHTML(error.message)}
                </div>
                <button class="jw-button" onclick="location.reload()">
                    Try Again
                </button>
            `);
        }
    }

    function showPhraseConfirmation(content, phrase) {
        render(content, `
            <div class="jw-title">Confirm Recovery Phrase</div>

            <div class="jw-text">
                Enter your 12-word recovery phrase in the box below
                to confirm that you saved it correctly.
            </div>

            <textarea
                class="jw-input"
                id="jwConfirmPhrase"
                rows="4"
                placeholder="Enter your 12 words in the correct order"
            ></textarea>

            <button class="jw-button" id="jwConfirm">
                Confirm Phrase
            </button>

            <div class="jw-message" id="jwMessage"></div>
        `);

        document.getElementById("jwConfirm")
            .addEventListener("click", () => {
                const entered = normalizePhrase(
                    document.getElementById("jwConfirmPhrase").value
                );

                if (entered !== normalizePhrase(phrase)) {
                    showMessage(
                        document.getElementById("jwMessage"),
                        "The phrase does not match. Check the words and order.",
                        true
                    );
                    return;
                }

                showCreatePin(content, phrase);
            });
    }

    function showCreatePin(content, phrase) {
        render(content, `
            <div class="jw-title">Create Wallet PIN</div>

            <div class="jw-text">
                Create an 8-digit PIN to unlock your wallet on this
                device. Your recovery phrase is still required to
                restore the wallet on another device.
            </div>

            <label>Create 8-digit PIN</label>

            <input
                class="jw-input"
                id="jwPin"
                type="password"
                inputmode="numeric"
                maxlength="8"
                placeholder="Create PIN"
            >

            <label>Confirm 8-digit PIN</label>

            <input
                class="jw-input"
                id="jwPinConfirm"
                type="password"
                inputmode="numeric"
                maxlength="8"
                placeholder="Confirm PIN"
            >

            <button class="jw-button" id="jwSave">
                Secure My Wallet
            </button>

            <div class="jw-message" id="jwMessage"></div>
        `);

        document.getElementById("jwSave")
            .addEventListener("click", async () => {
                const pin = document.getElementById("jwPin").value;
                const confirmPin =
                    document.getElementById("jwPinConfirm").value;

                const message = document.getElementById("jwMessage");

                if (!/^[0-9]{8}$/.test(pin)) {
                    showMessage(
                        message,
                        "Your PIN must contain exactly 8 numbers.",
                        true
                    );
                    return;
                }

                if (pin !== confirmPin) {
                    showMessage(message, "PINs do not match.", true);
                    return;
                }

                try {
                    const wallet = ethers.Wallet.fromPhrase(phrase);

                    unlockedWallet = wallet;

                    const encryptedRecord =
                        await encryptPrivateKey(wallet.privateKey, pin);

                    saveWallet(encryptedRecord);

                    showMessage(
                        message,
                        "Wallet secured successfully. Opening wallet..."
                    );

                    finishWallet();

                } catch (error) {
                    unlockedWallet = null;

                    showMessage(
                        message,
                        "Could not secure wallet. Please try again.",
                        true
                    );
                }
            });
    }

    async function unlock(content) {
        const pinInput = document.getElementById("jwPin");
        const message = document.getElementById("jwMessage");

        const pin = pinInput.value;

        if (!/^[0-9]{8}$/.test(pin)) {
            showMessage(
                message,
                "Enter your correct 8-digit PIN.",
                true
            );
            return;
        }

        const record = getStoredWallet();

        if (!record) {
            showMessage(
                message,
                "Wallet data was not found on this device.",
                true
            );
            return;
        }

        try {
            const privateKey = await decryptPrivateKey(record, pin);

            const wallet = new ethers.Wallet(privateKey);

            if (
                wallet.address.toLowerCase() !==
                record.address.toLowerCase()
            ) {
                throw new Error("Wallet verification failed.");
            }

            unlockedWallet = wallet;

            finishWallet();

        } catch (error) {
            unlockedWallet = null;

            showMessage(
                message,
                "Incorrect PIN or wallet data could not be unlocked.",
                true
            );
        }
    }

    function showRestore(content) {
        render(content, `
            <div class="jw-title">Restore Your Wallet</div>

            <div class="jw-text">
                Enter your original 12-word recovery phrase.
                This will restore the same wallet and address.
            </div>

            <textarea
                class="jw-input"
                id="jwRecoveryPhrase"
                rows="4"
                placeholder="Enter your 12-word recovery phrase"
            ></textarea>

            <button class="jw-button" id="jwRestoreContinue">
                Verify Recovery Phrase
            </button>

            <div class="jw-message" id="jwMessage"></div>

            <span class="jw-link" id="jwBack">
                Back
            </span>
        `);

        document.getElementById("jwRestoreContinue")
            .addEventListener("click", () => {
                const phrase = normalizePhrase(
                    document.getElementById("jwRecoveryPhrase").value
                );

                const message = document.getElementById("jwMessage");

                try {
                    const wallet = ethers.Wallet.fromPhrase(phrase);

                    if (!wallet.mnemonic) {
                        throw new Error("Invalid recovery phrase.");
                    }

                    showCreatePin(content, phrase);

                } catch (error) {
                    showMessage(
                        message,
                        "Invalid recovery phrase. Check all 12 words.",
                        true
                    );
                }
            });

        document.getElementById("jwBack")
            .addEventListener("click", () => {
                showWelcome(content, getStoredWallet());
            });
    }

    function finishWallet() {
        if (!unlockedWallet) return;

        window.JIBAD_WALLET = {
            address: unlockedWallet.address,

            getAddress: function () {
                return unlockedWallet.address;
            },

            isUnlocked: function () {
                return !!unlockedWallet;
            },

            getSigner: function () {
                if (!unlockedWallet) {
                    throw new Error("Wallet is locked.");
                }

                return unlockedWallet;
            },

            lock: function () {
                unlockedWallet = null;
                delete window.JIBAD_WALLET;
                location.reload();
            }
        };

        const overlay = document.getElementById("jibadWalletOverlay");

        if (overlay) {
            overlay.remove();
        }

        document.dispatchEvent(
            new CustomEvent("jibadWalletReady", {
                detail: {
                    address: unlockedWallet.address
                }
            })
        );

        if (typeof window.onJibadWalletReady === "function") {
            window.onJibadWalletReady(window.JIBAD_WALLET);
        }
    }

    function escapeHTML(value) {
        return String(value).replace(/[&<>"']/g, character => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#039;"
        })[character]);
    }

    async function init() {
        if (!window.supabase || !window.ethers) {
            alert(
                "JIBAD Wallet could not load. Please check your internet connection."
            );
            return;
        }

        if (!window.crypto || !window.crypto.subtle) {
            alert(
                "Your browser does not support secure wallet encryption. Use HTTPS."
            );
            return;
        }

        supabaseClient = window.supabase.createClient(
            SUPABASE_URL,
            SUPABASE_KEY
        );

        const { data, error } = await supabaseClient.auth.getUser();

        if (error || !data.user) {
            location.href = "auth.html";
            return;
        }

        currentUser = data.user;

        const { overlay, content } = createOverlay();

        showWelcome(content, getStoredWallet());
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", init, {
            once: true
        });
    } else {
        init();
    }

})();
