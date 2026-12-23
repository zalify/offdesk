import { createElement, type ComponentProps } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nProvider } from "@/lib/i18n";

/** What the app's root layout puts around every screen, for tests that render one. */
export function TestProviders(props: ComponentProps<typeof I18nProvider>) {
  return createElement(
    QueryClientProvider,
    { client: new QueryClient() },
    createElement(I18nProvider, props),
  );
}
