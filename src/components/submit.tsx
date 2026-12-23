'use client';

import { useFormStatus } from 'react-dom';

/** A submit button that says it is working while a slow server action runs. */
export function SubmitButton({ children, working, className }: { children: React.ReactNode; working: string; className?: string }) {
  const { pending } = useFormStatus();
  return (
    <button className={className} disabled={pending} aria-busy={pending}>
      {pending ? working : children}
    </button>
  );
}
