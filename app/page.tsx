export default function Home() {
  return (
    <div className="flex flex-1 items-center justify-center bg-zinc-50 px-6 py-16 font-sans dark:bg-black">
      <main className="flex max-w-2xl flex-col items-center gap-4 text-center">
        <p className="text-sm font-medium uppercase tracking-widest text-zinc-500 dark:text-zinc-400">
          Project Foundation
        </p>
        <h1 className="text-3xl font-semibold leading-tight tracking-tight text-zinc-950 dark:text-zinc-50 sm:text-4xl">
          Real Estate Management System
        </h1>
        <p className="text-base leading-7 text-zinc-600 dark:text-zinc-400">
          The application foundation is ready. Features will be built in a later
          stage. See{" "}
          <code className="rounded bg-black/[.06] px-1.5 py-0.5 font-mono text-[0.9em] dark:bg-white/[.08]">
            docs/
          </code>{" "}
          for the project plan.
        </p>
      </main>
    </div>
  );
}
