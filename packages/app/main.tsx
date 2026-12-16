import { createRoot } from "react-dom/client";
import RootLayout from "./app/_layout";

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Missing #root mount element");
}

createRoot(rootEl).render(<RootLayout />);
