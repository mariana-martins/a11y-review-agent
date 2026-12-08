import { CodeReviewer } from "@/features/review";

export default function HomePage() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-3xl px-6 py-10">
          <p className="text-xs font-semibold tracking-wider text-blue-700 uppercase">
            WCAG 2.2 AA Static Analysis
          </p>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Accessibility Code Reviewer
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            Paste an HTML or React/JSX snippet. The model proposes a review
            plan, one WCAG criterion per step; remove the steps you do not need,
            then run the review.
          </p>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-6 py-8">
        <CodeReviewer />
      </main>
    </div>
  );
}
