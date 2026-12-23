import {
    BrowserProvider,
    Contract,
    formatEther,
    formatUnits
} from "ethers";

const ERC20_ABI = [
    "function balanceOf(address owner) view returns (uint256)",
    "function decimals() view returns (uint8)",
    "function symbol() view returns (string)"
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

let provider = null;
let signer = null;
let account = null;
let chainId = null;

function getInjectedWallet() {
    if (!window.ethereum) {
        throw new Error(
            "No compatible wallet detected. Open JIBAD inside your wallet browser."
        );
    }

    return window.ethereum;
}

async function connect() {
    const wallet = getInjectedWallet();

    provider = new BrowserProvider(wallet);

    await provider.send(
        "eth_requestAccounts",
        []
    );

    signer = await provider.getSigner();

    account = await signer.getAddress();

    const network = await provider.getNetwork();

    chainId = Number(network.chainId);

    return getWallet();
}

async function getWallet() {
    if (!provider) {
        const wallet = getInjectedWallet();

        provider = new BrowserProvider(wallet);
    }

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
        network: NETWORKS[chainId] || "Unknown Network"
    };
}

async function getNativeBalance() {
    if (!account || !provider) {
        throw new Error("Connect your wallet first.");
    }

    const balance = await provider.getBalance(account);

    return formatEther(balance);
}

async function getTokenBalance(tokenAddress) {
    if (!account || !provider) {
        throw new Error("Connect your wallet first.");
    }

    if (!/^0x[a-fA-F0-9]{40}$/.test(tokenAddress)) {
        throw new Error("Invalid token address.");
    }

    const token = new Contract(
        tokenAddress,
        ERC20_ABI,
        provider
    );

    const [balance, decimals, symbol] =
        await Promise.all([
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

async function getBalances(tokenAddresses = []) {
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

async function switchNetwork(targetChainId) {
    const wallet = getInjectedWallet();

    const hexChainId =
        "0x" + Number(targetChainId).toString(16);

    await wallet.request({
        method: "wallet_switchEthereumChain",
        params: [
            { chainId: hexChainId }
        ]
    });

    provider = new BrowserProvider(wallet);

    signer = await provider.getSigner();

    account = await signer.getAddress();

    const network = await provider.getNetwork();

    chainId = Number(network.chainId);

    return getWallet();
}

function disconnect() {
    provider = null;
    signer = null;
    account = null;
    chainId = null;

    return true;
}

if (window.ethereum) {
    window.ethereum.on("accountsChanged", async accounts => {
        if (!accounts.length) {
            disconnect();
        } else {
            await getWallet();
        }

        window.dispatchEvent(
            new CustomEvent("jibadWalletChanged")
        );
    });

    window.ethereum.on("chainChanged", async () => {
        provider = null;
        signer = null;

        await getWallet();

        window.dispatchEvent(
            new CustomEvent("jibadNetworkChanged")
        );
    });
}

window.JIBADWallet = {
    connect,
    getWallet,
    getNativeBalance,
    getTokenBalance,
    getBalances,
    switchNetwork,
    disconnect
};

export {
    connect,
    getWallet,
    getNativeBalance,
    getTokenBalance,
    getBalances,
    switchNetwork,
    disconnect
};
