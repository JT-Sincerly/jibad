const CHAINS = {
  core: {
    name: "Core",
    rpc: "https://rpc.coredao.org",
    type: "EVM"
  },
  ethereum: {
    name: "Ethereum",
    rpc: "https://ethereum-rpc.publicnode.com",
    type: "EVM"
  },
  bsc: {
    name: "BNB Smart Chain",
    rpc: "https://bsc-rpc.publicnode.com",
    type: "EVM"
  },
  polygon: {
    name: "Polygon",
    rpc: "https://polygon-bor-rpc.publicnode.com",
    type: "EVM"
  },
  arbitrum: {
    name: "Arbitrum One",
    rpc: "https://arbitrum-one-rpc.publicnode.com",
    type: "EVM"
  },
  optimism: {
    name: "Optimism",
    rpc: "https://optimism-rpc.publicnode.com",
    type: "EVM"
  },
  base: {
    name: "Base",
    rpc: "https://base-rpc.publicnode.com",
    type: "EVM"
  },
  avalanche: {
    name: "Avalanche",
    rpc: "https://avalanche-c-chain-rpc.publicnode.com",
    type: "EVM"
  },
  solana: {
    name: "Solana",
    rpc: "https://api.mainnet-beta.solana.com",
    type: "SOLANA"
  }
};

function decodeString(hex) {
  if (!hex || hex === "0x") {
    throw new Error("Empty token response");
  }

  const data = hex.slice(2);

  // Standard ABI dynamic string
  if (data.length >= 128) {
    const offset = parseInt(data.slice(0, 64), 16) * 2;
    const length = parseInt(data.slice(offset, offset + 64), 16);
    const value = data.slice(offset + 64, offset + 64 + length * 2);

    if (value.length === length * 2) {
      return Buffer.from(value, "hex").toString("utf8");
    }
  }

  // bytes32 fallback
  if (data.length === 64) {
    return Buffer.from(data, "hex")
      .toString("utf8")
      .replace(/\0/g, "")
      .trim();
  }

  throw new Error("Unable to decode token information");
}

async function rpcCall(rpc, method, params) {
  const response = await fetch(rpc, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params
    }),
    signal: AbortSignal.timeout(10000)
  });

  if (!response.ok) {
    throw new Error(`RPC HTTP error: ${response.status}`);
  }

  const data = await response.json();

  if (data.error) {
    throw new Error(data.error.message || "RPC request failed");
  }

  return data.result;
}

async function getTokenInfo(chainId, address) {
  const chain = CHAINS[chainId];

  if (!chain) {
    throw new Error("Unsupported blockchain");
  }

  if (chain.type !== "EVM") {
    throw new Error(
      "Token discovery for this blockchain is not implemented yet"
    );
  }

  if (!/^0x[a-fA-F0-9]{40}$/.test(address)) {
    throw new Error("Invalid token contract address");
  }

  const contract = address.toLowerCase();

  const [nameResult, symbolResult, decimalsResult] =
    await Promise.all([
      rpcCall(chain.rpc, "eth_call", [
        { to: contract, data: "0x06fdde03" },
        "latest"
      ]),
      rpcCall(chain.rpc, "eth_call", [
        { to: contract, data: "0x95d89b41" },
        "latest"
      ]),
      rpcCall(chain.rpc, "eth_call", [
        { to: contract, data: "0x313ce567" },
        "latest"
      ])
    ]);

  const name = decodeString(nameResult);
  const symbol = decodeString(symbolResult);
  const decimals = parseInt(decimalsResult, 16);

  if (!name || !symbol || !Number.isInteger(decimals) ||
      decimals < 0 || decimals > 255) {
    throw new Error("Invalid token metadata");
  }

  return {
    blockchain: chain.name,
    chainId,
    tokenName: name,
    tokenSymbol: symbol,
    contractAddress: address,
    decimals,
    standard: "ERC-20",
    verified: false,
    source: "On-chain contract"
  };
}

module.exports = async (req, res) => {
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

  const chain = String(req.query.chain || "").toLowerCase();
  const address = String(req.query.address || "");

  if (!chain || !address) {
    return res.status(400).json({
      success: false,
      message: "Provide chain and address parameters"
    });
  }

  try {
    const token = await getTokenInfo(chain, address);

    return res.status(200).json({
      success: true,
      token
    });

  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message
    });
  }
};
