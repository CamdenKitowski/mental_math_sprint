import AppShell from "./app-shell";
import MentalMathGame from "./mental-math-game";
import { SprintStoreProvider } from "./sprint-store";

export default function Home() {
  return (
    <SprintStoreProvider>
      <AppShell sprint={<MentalMathGame />} />
    </SprintStoreProvider>
  );
}
