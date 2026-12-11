import { publicWorkspaceViewport } from './public-workspace-theme';
import { PublicSignIn } from './login/public-sign-in';

export const dynamic = 'force-dynamic';
export const generateViewport = publicWorkspaceViewport;

export default function HomePage() {
  return <PublicSignIn />;
}
