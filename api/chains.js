const CHAINS = [
    {
        id: "core",
        name: "Core",
        type: "EVM",
        chainId: 1116,
        symbol: "CORE",
        rpc: "https://rpc.coredao.org",
        explorer: "https://scan.coredao.org",
        enabled: true
    },
    {
        id: "ethereum",
        name: "Ethereum",
        type: "EVM",
        chainId: 1,
        symbol: "ETH",
        rpc: "https://ethereum-rpc.publicnode.com",
        explorer: "https://etherscan.io",
        enabled: true
    },
    {
        id: "bsc",
        name: "BNB Smart Chain",
        type: "EVM",
        chainId: 56,
        symbol: "BNB",
        rpc: "https://bsc-rpc.publicnode.com",
        explorer: "https://bscscan.com",
        enabled: true
    },
    {
        id: "polygon",
        name: "Polygon",
        type: "EVM",
        chainId: 137,
        symbol: "POL",
        rpc: "https://polygon-bor-rpc.publicnode.com",
        explorer: "https://polygonscan.com",
        enabled: true
    },
    {
        id: "arbitrum",
        name: "Arbitrum One",
        type: "EVM",
        chainId: 42161,
        symbol: "ETH",
        rpc: "https://arbitrum-one-rpc.publicnode.com",
        explorer: "https://arbiscan.io",
        enabled: true
    },
    {
        id: "optimism",
        name: "Optimism",
        type: "EVM",
        chainId: 10,
        symbol: "ETH",
        rpc: "https://optimism-rpc.publicnode.com",
        explorer: "https://optimistic.etherscan.io",
        enabled: true
    },
    {
        id: "base",
        name: "Base",
        type: "EVM",
        chainId: 8453,
        symbol: "ETH",
        rpc: "https://base-rpc.publicnode.com",
        explorer: "https://basescan.org",
        enabled: true
    },
    {
        id: "avalanche",
        name: "Avalanche",
        type: "EVM",
        chainId: 43114,
        symbol: "AVAX",
        rpc: "https://avalanche-c-chain-rpc.publicnode.com",
        explorer: "https://snowtrace.io",
        enabled: true
    },
    {
        id: "solana",
        name: "Solana",
        type: "SOLANA",
        chainId: null,
        symbol: "SOL",
        rpc: "https://api.mainnet-beta.solana.com",
        explorer: "https://explorer.solana.com",
        enabled: true
    }
];

module.exports = (req, res) => {

    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Content-Type", "application/json");

    if (req.method === "OPTIONS") {
        return res.status(200).end();
    }

    if (req.method !== "GET") {
        return res.status(405).json({
            success: false,
            message: "Method not allowed"
        });
    }

    const requestedChain = req.query.chain;

    if (requestedChain) {

        const chain = CHAINS.find(
            item => item.id === requestedChain.toLowerCase()
        );

        if (!chain || !chain.enabled) {
            return res.status(404).json({
                success: false,
                message: "Blockchain not found or disabled"
            });
        }

        return res.status(200).json({
            success: true,
            chain
        });
    }

    return res.status(200).json({
        success: true,
        service: "JIBAD Multi-Chain API",
        version: "1.0.0",
        totalChains: CHAINS.filter(c => c.enabled).length,
        chains: CHAINS.filter(c => c.enabled)
    });

};
