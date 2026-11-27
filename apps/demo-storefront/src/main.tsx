import React from 'react';
import ReactDOM from 'react-dom/client';
import flagsmith from 'flagsmith';
import { FlagsmithProvider } from 'flagsmith/react';
import App from './App.tsx';
import './styles.css';

const environmentID = import.meta.env.VITE_FLAGSMITH_ENV_KEY || '';
const api = import.meta.env.VITE_FLAGSMITH_API_URL || 'http://localhost:8000/api/v1/';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {environmentID ? (
      <FlagsmithProvider
        flagsmith={flagsmith}
        options={{
          environmentID,
          api,
          cacheFlags: false,
        }}
      >
        <App />
      </FlagsmithProvider>
    ) : (
      <div className="setup-required">
        <h1>FlagLens Demo Storefront</h1>
        <p>
          Missing <code>VITE_FLAGSMITH_ENV_KEY</code> in{' '}
          <code>apps/demo-storefront/.env</code>.
        </p>
        <p>
          Run <code>npm run stack:up</code> from the repository root to boot self-hosted
          Flagsmith and generate your environment config automatically.
        </p>
      </div>
    )}
  </React.StrictMode>
);
