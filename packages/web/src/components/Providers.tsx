"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createConfig, http, WagmiProvider } from "wagmi";
import { injected } from "wagmi/connectors";
import {
  ACTIVE_CHAIN,
  ACTIVE_RPC_URL,
  IS_TESTNET,
  xLayerMainnet,
  xLayerTestnet,
} from "@/lib/contracts/config";
import {
  clearSessionKeypair,
  loadSessionKeypair,
  saveSessionKeypair,
  type LocalPQKeypair,
} from "@/lib/pq/clientKeyfile";

export const wagmiConfig = createConfig({
  chains: [ACTIVE_CHAIN],
  connectors: [injected({ shimDisconnect: true })],
  transports: {
    [xLayerTestnet.id]: http(
      IS_TESTNET ? ACTIVE_RPC_URL : "https://testrpc.xlayer.tech/terigon"
    ),
    [xLayerMainnet.id]: http(
      !IS_TESTNET ? ACTIVE_RPC_URL : "https://rpc.xlayer.tech"
    ),
  },
  ssr: true,
});

interface PQShieldContextValue {
  keypair: LocalPQKeypair | null;
  setKeypair: (kp: LocalPQKeypair | null) => void;
}

const PQShieldContext = createContext<PQShieldContextValue>({
  keypair: null,
  setKeypair: () => {},
});

export function usePQShield() {
  return useContext(PQShieldContext);
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  const [keypair, setKeypairState] = useState<LocalPQKeypair | null>(null);

  useEffect(() => {
    setKeypairState(loadSessionKeypair());
  }, []);

  const setKeypair = (kp: LocalPQKeypair | null) => {
    setKeypairState(kp);
    if (kp) {
      saveSessionKeypair(kp);
    } else {
      clearSessionKeypair();
    }
  };

  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <PQShieldContext.Provider value={{ keypair, setKeypair }}>
          {children}
        </PQShieldContext.Provider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
