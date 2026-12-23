// ============================================
// JIBAD MULTI-WALLET CONNECTION MODULE
// ============================================

const JIBAD_WALLETS = {
    account: null,
    provider: null,
    connected: false,
    chainId: null
};

const JIBAD_NETWORKS = {
    ethereum: 1,
    bsc: 56,
    polygon: 137,
    arbitrum: 42161,
    optimism: 10,
    base: 8453,
    avalanche: 43114,
    core: 1116
};

// ============================================
// DETECT AVAILABLE WALLETS
// ============================================

function detectJibadWallets() {
    const wallets = [];

    if (!window.ethereum) {
        return wallets;
    }

    if (Array.isArray(window.ethereum.providers)) {
        window.ethereum.providers.forEach((provider, index) => {
            wallets.push({
                id: index,
                provider,
                name: provider.isMetaMask
                    ? "MetaMask"
                    : provider.isTrust
                    ? "Trust Wallet"
                    : provider.isCoinbaseWallet
                    ? "Coinbase Wallet"
                    : provider.isRabby
                    ? "Rabby"
                    : "EVM Wallet " + (index + 1)
            });
        });
    } else {
        wallets.push({
            id: 0,
            provider: window.ethereum,
            name: window.ethereum.isMetaMask
                ? "MetaMask"
                : window.ethereum.isTrust
                ? "Trust Wallet"
                : window.ethereum.isCoinbaseWallet
                ? "Coinbase Wallet"
                : "Detected EVM Wallet"
        });
    }

    return wallets;
}

// ============================================
// CONNECT WALLET
// ============================================

async function connectJibadWallet(walletIndex = 0) {
    try {
        const wallets = detectJibadWallets();

        if (!wallets.length) {
            throw new Error(
                "No browser wallet detected. Open JIBAD inside a compatible wallet browser."
            );
        }

        const selected = wallets.find(
            wallet => wallet.id === walletIndex
        );

        if (!selected) {
            throw new Error("Selected wallet was not found.");
        }

        const provider = selected.provider;

        const accounts = await provider.request({
            method: "eth_requestAccounts"
        });

        if (!accounts || !accounts.length) {
            throw new Error("Wallet connection was not completed.");
        }

        const chainId = await provider.request({
            method: "eth_chainId"
        });

        JIBAD_WALLETS.account = accounts[0];
        JIBAD_WALLETS.provider = provider;
        JIBAD_WALLETS.connected = true;
        JIBAD_WALLETS.chainId = parseInt(chainId, 16);

        provider.on("accountsChanged", accounts => {
            JIBAD_WALLETS.account = accounts[0] || null;
            JIBAD_WALLETS.connected = !!accounts[0];

            window.dispatchEvent(
                new CustomEvent("jibadWalletChanged", {
                    detail: JIBAD_WALLETS
                })
            );
        });

        provider.on("chainChanged", chainId => {
            JIBAD_WALLETS.chainId = parseInt(chainId, 16);

            window.dispatchEvent(
                new CustomEvent("jibadNetworkChanged", {
                    detail: JIBAD_WALLETS
                })
            );
        });

        window.dispatchEvent(
            new CustomEvent("jibadWalletConnected", {
                detail: JIBAD_WALLETS
            })
        );

        return JIBAD_WALLETS;

    } catch (error) {
        console.error("JIBAD wallet error:", error);
        throw error;
    }
}

// ============================================
// DISCONNECT WALLET
// ============================================

function disconnectJibadWallet() {
    JIBAD_WALLETS.account = null;
    JIBAD_WALLETS.provider = null;
    JIBAD_WALLETS.connected = false;
    JIBAD_WALLETS.chainId = null;

    window.dispatchEvent(
        new CustomEvent("jibadWalletDisconnected")
    );
}

// ============================================
// SWITCH NETWORK
// ============================================

async function switchJibadNetwork(network) {
    const provider = JIBAD_WALLETS.provider;

    if (!provider || !JIBAD_WALLETS.connected) {
        throw new Error("Connect your wallet first.");
    }

    const chainId = JIBAD_NETWORKS[network];

    if (!chainId) {
        throw new Error("Unsupported JIBAD network.");
    }

    try {
        await provider.request({
            method: "wallet_switchEthereumChain",
            params: [{
                chainId: "0x" + chainId.toString(16)
            }]
        });
    } catch (error) {
        if (error.code === 4902) {
            throw new Error(
                "This network is not configured in your wallet yet."
            );
        }

        throw error;
    }
}

// ============================================
// GET WALLET INFORMATION
// ============================================

function getJibadWallet() {
    return { ...JIBAD_WALLETS };
}

function getJibadAvailableWallets() {
    return detectJibadWallets().map(wallet => ({
        id: wallet.id,
        name: wallet.name
    }));
}

window.JIBADWallet = {
    connect: connectJibadWallet,
    disconnect: disconnectJibadWallet,
    switchNetwork: switchJibadNetwork,
    getWallet: getJibadWallet,
    getAvailableWallets: getJibadAvailableWallets
};
