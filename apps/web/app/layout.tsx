import { KitchenProvider } from "@/components/kitchen-app";
import "./globals.css";
export const metadata = {
  title: "Svaad.ai · The family recipe archive",
  description: "Turn your spoken recipes into bilingual cookbooks.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <KitchenProvider>{children}</KitchenProvider>
      </body>
    </html>
  );
}
