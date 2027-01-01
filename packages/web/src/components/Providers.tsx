"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createConfig, http, WagmiProvider } from "wagmi";
import { injected } from "wagmi/connectors";
import { xLayerMainnet } from "@/lib/contracts/config";
import {
  clearSessionKeypair,
  loadSessionKeypair,
  saveSessionKeypair,
  type LocalPQKeypair,
} from "@/lib/pq/clientKeyfile";

export const wagmiConfig = createConfig({
  chains: [xLayerMainnet],
  connectors: [injected({ shimDisconnect: true })],
  transports: {
    [xLayerMainnet.id]: http(
      process.env.NEXT_PUBLIC_XLAYER_RPC_URL || "https://rpc.xlayer.tech"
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
