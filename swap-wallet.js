import {
    BrowserProvider,
    Contract,
    formatEther,
    formatUnits
} from "ethers";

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

const MAX_UINT256 =
    "0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";

const ZERO_ADDRESS =
    "0x0000000000000000000000000000000000000000";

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

async function refreshProvider() {
    const wallet = getInjectedWallet();

    provider = new BrowserProvider(wallet);
    signer = await provider.getSigner();
    account = await signer.getAddress();

    const network = await provider.getNetwork();

    chainId = Number(network.chainId);

    return getWallet();
}

async function connect() {
    const wallet = getInjectedWallet();

    provider = new BrowserProvider(wallet);

    await provider.send("eth_requestAccounts", []);

    return refreshProvider();
}

async function getWallet() {
    if (!provider) {
        provider = new BrowserProvider(getInjectedWallet());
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
        params: [{ chainId: hexChainId }]
    });

    return refreshProvider();
}

// ======================================
// EXECUTE LI.FI SWAP OR BRIDGE QUOTE
// ======================================

async function executeQuote(quote, expectedChainId) {

    if (!quote || !quote.transactionRequest) {
        throw new Error(
            "This quote does not contain an executable transaction."
        );
    }

    const targetChain = Number(expectedChainId);

    if (!Number.isInteger(targetChain) || targetChain <= 0) {
        throw new Error("Invalid transaction network.");
    }

    await refreshProvider();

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

    if (
        !transaction.to ||
        !transaction.data
    ) {
        throw new Error(
            "The quote contains an incomplete transaction request."
        );
    }

    if (
        !/^0x[a-fA-F0-9]{40}$/.test(transaction.to)
    ) {
        throw new Error(
            "Invalid transaction destination."
        );
    }

    const fromAmount = BigInt(
        estimate.fromAmount
    );

    const approvalAddress =
        estimate.approvalAddress;

    const tokenAddress =
        estimate.fromToken?.address;

    const isNativeToken =
        !tokenAddress ||
        tokenAddress.toLowerCase() === ZERO_ADDRESS.toLowerCase() ||
        tokenAddress.toLowerCase() ===
            "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";

    // ERC-20 TOKEN APPROVAL

    if (!isNativeToken) {

        if (
            !/^0x[a-fA-F0-9]{40}$/.test(tokenAddress)
        ) {
            throw new Error(
                "Invalid source token address."
            );
        }

        if (
            !approvalAddress ||
            !/^0x[a-fA-F0-9]{40}$/.test(approvalAddress)
        ) {
            throw new Error(
                "LI.FI did not provide a valid token approval address."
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

            window.dispatchEvent(
                new CustomEvent("jibadTransactionStatus", {
                    detail: "Waiting for token approval in your wallet..."
                })
            );

            const approval = await token.approve(
                approvalAddress,
                MAX_UINT256
            );

            window.dispatchEvent(
                new CustomEvent("jibadTransactionStatus", {
                    detail: "Token approval submitted. Waiting for confirmation..."
                })
            );

            await approval.wait(1);

            window.dispatchEvent(
                new CustomEvent("jibadTransactionStatus", {
                    detail: "Token approved successfully."
                })
            );
        }
    }

    // CHECK TRANSACTION NETWORK AGAIN

    const currentNetwork = await provider.getNetwork();

    if (Number(currentNetwork.chainId) !== targetChain) {
        throw new Error(
            "Wallet network changed. Please request a new quote."
        );
    }

    // SEND TRANSACTION

    const txRequest = {
        to: transaction.to,
        data: transaction.data,
        value: transaction.value || "0"
    };

    if (transaction.gasLimit) {
        txRequest.gasLimit = BigInt(transaction.gasLimit);
    }

    if (transaction.gasPrice) {
        txRequest.gasPrice = BigInt(transaction.gasPrice);
    }

    if (transaction.maxFeePerGas) {
        txRequest.maxFeePerGas =
            BigInt(transaction.maxFeePerGas);
    }

    if (transaction.maxPriorityFeePerGas) {
        txRequest.maxPriorityFeePerGas =
            BigInt(transaction.maxPriorityFeePerGas);
    }

    window.dispatchEvent(
        new CustomEvent("jibadTransactionStatus", {
            detail: "Waiting for your transaction approval..."
        })
    );

    const submitted = await signer.sendTransaction(
        txRequest
    );

    window.dispatchEvent(
        new CustomEvent("jibadTransactionSubmitted", {
            detail: {
                hash: submitted.hash,
                chainId: targetChain
            }
        })
    );

    window.dispatchEvent(
        new CustomEvent("jibadTransactionStatus", {
            detail: "Transaction submitted. Waiting for blockchain confirmation..."
        })
    );

    // WAIT FOR SOURCE CHAIN CONFIRMATION

    const receipt = await submitted.wait(1);

    if (!receipt || Number(receipt.status) !== 1) {
        throw new Error(
            "The blockchain transaction failed."
        );
    }

    window.dispatchEvent(
        new CustomEvent("jibadTransactionConfirmed", {
            detail: {
                hash: submitted.hash,
                chainId: targetChain,
                blockNumber: receipt.blockNumber
            }
        })
    );

    return {
        hash: submitted.hash,
        chainId: targetChain,
        blockNumber: receipt.blockNumber,
        status: "confirmed",
        receipt
    };
}

function disconnect() {
    provider = null;
    signer = null;
    account = null;
    chainId = null;

    return true;
}

// ======================================
// WALLET EVENTS
// ======================================

if (window.ethereum) {

    window.ethereum.on(
        "accountsChanged",
        async accounts => {

            if (!accounts.length) {
                disconnect();
            } else {
                await getWallet();
            }

            window.dispatchEvent(
                new CustomEvent("jibadWalletChanged")
            );
        }
    );

    window.ethereum.on(
        "chainChanged",
        async () => {

            provider = null;
            signer = null;

            await getWallet();

            window.dispatchEvent(
                new CustomEvent("jibadNetworkChanged")
            );
        }
    );
}

// ======================================
// PUBLIC JIBAD WALLET FUNCTIONS
// ======================================

window.JIBADWallet = {
    connect,
    getWallet,
    getNativeBalance,
    getTokenBalance,
    getBalances,
    switchNetwork,
    executeQuote,
    disconnect
};

export {
    connect,
    getWallet,
    getNativeBalance,
    getTokenBalance,
    getBalances,
    switchNetwork,
    executeQuote,
    disconnect
};
