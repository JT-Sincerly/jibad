import {
    BrowserProvider,
    Contract,
    formatEther,
    formatUnits,
    isAddress
} from "ethers";

import { createAppKit } from "@reown/appkit";
import { EthersAdapter } from "@reown/appkit-adapter-ethers";

import {
    mainnet,
    bsc,
    polygon,
    arbitrum,
    optimism,
    base,
    avalanche
} from "@reown/appkit/networks";

// ======================================
// JIBAD CONFIGURATION
// ======================================

const PROJECT_ID =
    import.meta.env.VITE_PROJECT_ID ||
    "1cf81dd40ebc79629933f2c544388cf8";

const ERC20_ABI = [
    "function balanceOf(address owner) view returns (uint256)",
    "function decimals() view returns (uint8)",
    "function symbol() view returns (string)",
    "function allowance(address owner, address spender) view returns (uint256)",
    "function approve(address spender, uint256 amount) returns (bool)"
];

const NETWORKS = {
    1: "Ethereum",
    56: "BNB Smart Chain",
    137: "Polygon",
    42161: "Arbitrum",
    10: "Optimism",
    8453: "Base",
    43114: "Avalanche",
    1116: "Core"
};

const ZERO_ADDRESS =
    "0x0000000000000000000000000000000000000000";

const NATIVE_TOKEN =
    "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";

// ======================================
// REOWN NETWORK CONFIGURATION
// ======================================

const coreNetwork = {
    id: 1116,
    caipNetworkId: "eip155:1116",
    chainNamespace: "eip155",
    name: "Core",
    nativeCurrency: {
        name: "Core",
        symbol: "CORE",
        decimals: 18
    },
    rpcUrls: {
        default: {
            http: ["https://rpc.coredao.org"]
        }
    },
    blockExplorers: {
        default: {
            name: "Core Explorer",
            url: "https://scan.coredao.org"
        }
    }
};

const supportedNetworks = [
    mainnet,
    bsc,
    polygon,
    arbitrum,
    optimism,
    base,
    avalanche,
    coreNetwork
];

const metadata = {
    name: "JIBAD",
    description: "JIBAD Multi-Chain Swap and Bridge Ecosystem",
    url: window.location.origin,
    icons: [
        window.location.origin + "/jibad-logo.png.PNG"
    ]
};

// ======================================
// INITIALIZE REOWN APPKIT
// ======================================

const appKit = createAppKit({
    adapters: [
        new EthersAdapter()
    ],
    networks: supportedNetworks,
    defaultNetwork: mainnet,
    projectId: PROJECT_ID,
    metadata,
    features: {
        analytics: true,
        email: false,
        socials: false,
        swaps: false,
        onramp: false
    }
});

// ======================================
// WALLET STATE
// ======================================

let provider = null;
let signer = null;
let account = null;
let chainId = null;
let walletProvider = null;

let walletEventListeners = [];

function emit(name, detail = {}) {
    window.dispatchEvent(
        new CustomEvent(name, { detail })
    );
}

function status(message) {
    emit("jibadTransactionStatus", message);
}

function getNetworkName(id) {
    return NETWORKS[Number(id)] || "Unknown Network";
}

// ======================================
// GET REOWN WALLET PROVIDER
// ======================================

async function refreshProvider() {

    const wallet = await appKit.getWalletProvider("eip155");

    if (!wallet) {
        throw new Error(
            "No connected wallet provider. Connect your wallet first."
        );
    }

    walletProvider = wallet;

    provider = new BrowserProvider(walletProvider);

    const accounts = await provider.send(
        "eth_accounts",
        []
    );

    if (!accounts || !accounts.length) {
        throw new Error("No wallet account is connected.");
    }

    account = accounts[0];

    signer = await provider.getSigner(account);

    const network = await provider.getNetwork();

    chainId = Number(network.chainId);

    return getWallet();
}

// ======================================
// CONNECT WALLET
// ======================================

async function connect() {

    await appKit.open({
        view: "Connect"
    });

    // Allow the wallet connection state to update.
    await new Promise(resolve => setTimeout(resolve, 1000));

    const wallet = await appKit.getWalletProvider("eip155");

    if (!wallet) {
        return getWallet();
    }

    await refreshProvider();

    emit("jibadWalletChanged");

    return getWallet();
}

// ======================================
// OPEN WALLET MODAL
// ======================================

async function openModal() {
    await appKit.open({
        view: "Connect"
    });
}

// ======================================
// GET WALLET
// ======================================

async function getWallet() {

    try {

        const wallet = await appKit.getWalletProvider("eip155");

        if (!wallet) {
            return {
                connected: false,
                address: null,
                chainId: null,
                network: null
            };
        }

        walletProvider = wallet;

        provider = new BrowserProvider(walletProvider);

        const accounts = await provider.send(
            "eth_accounts",
            []
        );

        if (!accounts.length) {
            return {
                connected: false,
                address: null,
                chainId: null,
                network: null
            };
        }

        account = accounts[0];

        signer = await provider.getSigner(account);

        const network = await provider.getNetwork();

        chainId = Number(network.chainId);

        return {
            connected: true,
            address: account,
            shortAddress:
                account.slice(0, 6) +
                "..." +
                account.slice(-4),
            chainId,
            network: getNetworkName(chainId)
        };

    } catch (error) {

        return {
            connected: false,
            address: null,
            chainId: null,
            network: null,
            error: error.message
        };
    }
}

// ======================================
// ENSURE CONNECTED WALLET
// ======================================

async function requireWallet() {

    const wallet = await getWallet();

    if (!wallet.connected) {
        throw new Error("Connect your wallet first.");
    }

    await refreshProvider();

    return wallet;
}

// ======================================
// NATIVE BALANCE
// ======================================

async function getNativeBalance() {

    await requireWallet();

    const balance = await provider.getBalance(account);

    return formatEther(balance);
}

// ======================================
// TOKEN BALANCE
// ======================================

async function getTokenBalance(tokenAddress) {

    await requireWallet();

    if (!isAddress(tokenAddress)) {
        throw new Error("Invalid token address.");
    }

    const token = new Contract(
        tokenAddress,
        ERC20_ABI,
        provider
    );

    const [
        balance,
        decimals,
        symbol
    ] = await Promise.all([
        token.balanceOf(account),
        token.decimals(),
        token.symbol()
    ]);

    return {
        symbol,
        decimals: Number(decimals),
        rawBalance: balance.toString(),
        balance: formatUnits(balance, decimals)
    };
}

// ======================================
// GET ALL BALANCES
// ======================================

async function getBalances(tokenAddresses = []) {

    await requireWallet();

    const nativeBalance = await getNativeBalance();

    const tokens = await Promise.all(
        tokenAddresses.map(async address => {

            try {

                return {
                    address,
                    ...(await getTokenBalance(address))
                };

            } catch (error) {

                return {
                    address,
                    error: error.message
                };
            }
        })
    );

    return {
        address: account,
        chainId,
        nativeBalance,
        tokens
    };
}

// ======================================
// SWITCH NETWORK
// ======================================

async function switchNetwork(targetChainId) {

    await requireWallet();

    const target = Number(targetChainId);

    if (!NETWORKS[target]) {
        throw new Error("Unsupported JIBAD network.");
    }

    const hexChainId =
        "0x" + target.toString(16);

    try {

        await walletProvider.request({
            method: "wallet_switchEthereumChain",
            params: [
                { chainId: hexChainId }
            ]
        });

    } catch (error) {

        if (error.code === 4902) {
            throw new Error(
                "This network is not configured in your wallet. Add it to your wallet first."
            );
        }

        throw error;
    }

    await new Promise(resolve => setTimeout(resolve, 800));

    return refreshProvider();
}

// ======================================
// VALIDATE TRANSACTION
// ======================================

function validateTransaction(transaction) {

    if (!transaction || !transaction.to || !transaction.data) {
        throw new Error(
            "Incomplete transaction request."
        );
    }

    if (!isAddress(transaction.to)) {
        throw new Error(
            "Invalid transaction destination."
        );
    }

    if (
        typeof transaction.data !== "string" ||
        !transaction.data.startsWith("0x")
    ) {
        throw new Error(
            "Invalid transaction data."
        );
    }

    if (
        transaction.data.length < 10
    ) {
        throw new Error(
            "Transaction data is incomplete."
        );
    }

    return true;
}

// ======================================
// EXECUTE LI.FI SWAP OR BRIDGE
// ======================================

async function executeQuote(quote, expectedChainId) {

    if (!quote || !quote.transactionRequest) {
        throw new Error(
            "This quote does not contain an executable transaction."
        );
    }

    const targetChain = Number(expectedChainId);

    if (
        !Number.isInteger(targetChain) ||
        targetChain <= 0
    ) {
        throw new Error("Invalid transaction network.");
    }

    await requireWallet();

    if (chainId !== targetChain) {
        await switchNetwork(targetChain);
    }

    await refreshProvider();

    if (chainId !== targetChain) {
        throw new Error(
            "Your wallet is connected to the wrong network."
        );
    }

    const transaction = quote.transactionRequest;
    const estimate = quote.estimate;

    validateTransaction(transaction);

    if (!estimate || !estimate.fromAmount) {
        throw new Error(
            "The quote is missing its source amount."
        );
    }

    const fromAmount = BigInt(
        estimate.fromAmount
    );

    if (fromAmount <= 0n) {
        throw new Error(
            "Invalid transaction amount."
        );
    }

    const tokenAddress =
        estimate.fromToken?.address;

    const approvalAddress =
        estimate.approvalAddress;

    const isNativeToken =
        !tokenAddress ||
        tokenAddress.toLowerCase() === ZERO_ADDRESS.toLowerCase() ||
        tokenAddress.toLowerCase() === NATIVE_TOKEN.toLowerCase();

    // ==================================
    // ERC20 APPROVAL
    // ==================================

    if (!isNativeToken) {

        if (!isAddress(tokenAddress)) {
            throw new Error(
                "Invalid source token address."
            );
        }

        if (!approvalAddress || !isAddress(approvalAddress)) {
            throw new Error(
                "LI.FI did not provide a valid approval address."
            );
        }

        const token = new Contract(
            tokenAddress,
            ERC20_ABI,
            signer
        );

        const allowance = await token.allowance(
            account,
            approvalAddress
        );

        if (allowance < fromAmount) {

            status(
                "Waiting for token approval in your wallet..."
            );

            // Approve only the amount required by this quote.
            const approval = await token.approve(
                approvalAddress,
                fromAmount
            );

            status(
                "Approval submitted. Waiting for confirmation..."
            );

            const approvalReceipt = await approval.wait(1);

            if (
                !approvalReceipt ||
                Number(approvalReceipt.status) !== 1
            ) {
                throw new Error(
                    "Token approval failed."
                );
            }

            status("Token approved successfully.");
        }
    }

    // ==================================
    // CHECK NETWORK BEFORE EXECUTION
    // ==================================

    const currentNetwork = await provider.getNetwork();

    if (Number(currentNetwork.chainId) !== targetChain) {
        throw new Error(
            "Wallet network changed. Request a new quote."
        );
    }

    // ==================================
    // BUILD TRANSACTION
    // ==================================

    const txRequest = {
        from: account,
        to: transaction.to,
        data: transaction.data,
        value: transaction.value || "0"
    };

    if (transaction.gasLimit) {
        txRequest.gasLimit =
            BigInt(transaction.gasLimit);
    }

    if (transaction.gasPrice) {
        txRequest.gasPrice =
            BigInt(transaction.gasPrice);
    }

    if (transaction.maxFeePerGas) {
        txRequest.maxFeePerGas =
            BigInt(transaction.maxFeePerGas);
    }

    if (transaction.maxPriorityFeePerGas) {
        txRequest.maxPriorityFeePerGas =
            BigInt(transaction.maxPriorityFeePerGas);
    }

    // ==================================
    // SIMULATE TRANSACTION
    // ==================================

    status(
        "Checking transaction before wallet confirmation..."
    );

    try {

        await provider.call(txRequest);

    } catch (error) {

        console.error(
            "JIBAD transaction simulation failed:",
            error
        );

        throw new Error(
            "Transaction simulation failed. Your funds have not been sent. Request a fresh quote or check the selected wallet and network."
        );
    }

    // ==================================
    // SEND TRANSACTION
    // ==================================

    status(
        "Simulation passed. Waiting for your wallet confirmation..."
    );

    const submitted = await signer.sendTransaction(
        txRequest
    );

    emit("jibadTransactionSubmitted", {
        hash: submitted.hash,
        chainId: targetChain
    });

    status(
        "Transaction submitted. Waiting for blockchain confirmation..."
    );

    // ==================================
    // WAIT FOR SOURCE CHAIN
    // ==================================

    const receipt = await submitted.wait(1);

    if (!receipt || Number(receipt.status) !== 1) {
        throw new Error(
            "The blockchain transaction failed."
        );
    }

    emit("jibadTransactionConfirmed", {
        hash: submitted.hash,
        chainId: targetChain,
        blockNumber: receipt.blockNumber
    });

    return {
        hash: submitted.hash,
        chainId: targetChain,
        blockNumber: receipt.blockNumber,
        status: "confirmed",
        receipt
    };
}

// ======================================
// DISCONNECT
// ======================================

async function disconnect() {

    try {
        await appKit.disconnect();
    } catch (error) {
        console.warn(
            "Wallet disconnect:",
            error.message
        );
    }

    provider = null;
    signer = null;
    account = null;
    chainId = null;
    walletProvider = null;

    emit("jibadWalletChanged");

    return true;
}

// ======================================
// APPKIT STATE LISTENER
// ======================================

if (typeof appKit.subscribeState === "function") {

    appKit.subscribeState(async state => {

        try {

            if (
                state &&
                state.open === false
            ) {
                const wallet = await getWallet();

                if (wallet.connected) {
                    emit("jibadWalletChanged");
                }
            }

        } catch (error) {
            console.warn(error);
        }
    });
}

// ======================================
// WALLET PROVIDER EVENTS
// ======================================

function attachWalletEvents(wallet) {

    if (!wallet || typeof wallet.on !== "function") {
        return;
    }

    wallet.removeListener?.(
        "accountsChanged",
        handleAccountsChanged
    );

    wallet.removeListener?.(
        "chainChanged",
        handleChainChanged
    );

    wallet.on(
        "accountsChanged",
        handleAccountsChanged
    );

    wallet.on(
        "chainChanged",
        handleChainChanged
    );
}

async function handleAccountsChanged(accounts) {

    if (!accounts || !accounts.length) {

        provider = null;
        signer = null;
        account = null;
        chainId = null;

    } else {

        try {
            await refreshProvider();
        } catch (error) {
            console.warn(error);
        }
    }

    emit("jibadWalletChanged");
}

async function handleChainChanged() {

    provider = null;
    signer = null;

    try {
        await refreshProvider();
    } catch (error) {
        console.warn(error);
    }

    emit("jibadNetworkChanged");
}

// ======================================
// CONNECTED PROVIDER TRACKING
// ======================================

async function syncWalletProvider() {

    try {

        const wallet = await appKit.getWalletProvider("eip155");

        if (wallet) {
            attachWalletEvents(wallet);
        }

    } catch (error) {
        console.warn(error);
    }
}

if (typeof appKit.subscribeProviders === "function") {

    appKit.subscribeProviders(providers => {

        const wallet = providers?.["eip155"];

        if (wallet) {
            attachWalletEvents(wallet);
        }
    });
}

// ======================================
// PUBLIC JIBAD WALLET API
// ======================================

window.JIBADWallet = {

    connect,

    openModal,

    getWallet,

    getNativeBalance,

    getTokenBalance,

    getBalances,

    switchNetwork,

    executeQuote,

    disconnect,

    getAppKit: () => appKit

};

// ======================================
// AUTO RESTORE SESSION
// ======================================

window.addEventListener("load", async () => {

    try {

        await syncWalletProvider();

        const wallet = await getWallet();

        if (wallet.connected) {
            await refreshProvider();
            emit("jibadWalletChanged");
        }

    } catch (error) {
        console.warn(
            "JIBAD wallet restoration:",
            error.message
        );
    }
});

// ======================================
// EXPORTS
// ======================================

export {
    connect,
    openModal,
    getWallet,
    getNativeBalance,
    getTokenBalance,
    getBalances,
    switchNetwork,
    executeQuote,
    disconnect
};
