import { createRoot } from "react-dom/client";
import RootLayout from "./app/_layout";
import { installFeedbackLog } from "./lib/feedbackLog";

// 问题反馈 (OFF-176): remember the last errors, in memory, for a report
installFeedbackLog();

const rootEl = document.getElementById("root");
if (!rootEl) {
  throw new Error("Missing #root mount element");
}

createRoot(rootEl).render(<RootLayout />);
