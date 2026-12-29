export interface RuntimeDetectionInput {
  env: Record<string, string | undefined>;
  execArgv: string[];
  argv: string[];
  hasProdBundle: boolean;
}

export interface ResolvedServerRuntime {
  runningUnderTsx: boolean;
  isExplicitDev: boolean;
  isProdRuntime: boolean;
  isProd: boolean;
  port: number;
}

export function resolveServerPort(input: {
  env: Record<string, string | undefined>;
  argv: string[];
  isProdRuntime: boolean;
}): number {
  const { env, argv, isProdRuntime } = input;
  const portArgIndex = argv.indexOf('--port');
  if (portArgIndex !== -1 && argv[portArgIndex + 1]) {
    const parsed = Number(argv[portArgIndex + 1]);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }

  const envPort = Number(env.PORT);
  if (!Number.isNaN(envPort) && envPort > 0) {
    if (isProdRuntime || envPort !== 8080) {
      return envPort;
    }
  }

  return isProdRuntime && env.K_SERVICE ? 8080 : 3000;
}

export function resolveServerRuntime(input: RuntimeDetectionInput): ResolvedServerRuntime {
  const { env, execArgv, argv, hasProdBundle } = input;
  const runningUnderTsx = execArgv.some((arg) => arg.includes('tsx'));
  const kService = (env.K_SERVICE || '').trim();

  // AI Studio development previews run inside Cloud Run with K_SERVICE=ais-dev-* and
  // NODE_ENV=development. Never treat those dev processes as production static servers,
  // because rebuilding dist/ would race with express.static / sendFile on dist/index.html.
  const isExplicitDev =
    env.NODE_ENV === 'development' ||
    env.npm_lifecycle_event === 'dev' ||
    runningUnderTsx ||
    kService.startsWith('ais-dev-');

  const isProdRuntime =
    !isExplicitDev &&
    (env.NODE_ENV === 'production' ||
      env.npm_lifecycle_event === 'start' ||
      Boolean(kService || env.CLOUD_RUN_JOB) ||
      !runningUnderTsx);

  const isProd = hasProdBundle && isProdRuntime;
  const port = resolveServerPort({ env, argv, isProdRuntime });

  return {
    runningUnderTsx,
    isExplicitDev,
    isProdRuntime,
    isProd,
    port,
  };
}
