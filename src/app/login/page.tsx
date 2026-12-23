import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth';
import { loginAction } from '@/app/actions';
import { Flash, type SearchParams } from '@/components/ui';

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  if (await currentUser()) redirect('/');
  return (
    <div className="login panel">
      <h1>RP Meta Tool</h1>
      <p className="muted small">Sign in to manage ads for AkshayaVeda, Dr Nourish and Pepzyde Plus.</p>
      <Flash searchParams={searchParams} />
      <form action={loginAction}>
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" required autoComplete="username" />
        <label htmlFor="password">Password</label>
        <input id="password" name="password" type="password" required autoComplete="current-password" />
        <p>
          <button className="primary" type="submit">Sign in</button>
        </p>
      </form>
    </div>
  );
}
