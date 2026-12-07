const { chromium } = require('playwright');
const fs = require('fs');

const BASE_URL = process.env.BASE_URL || 'https://meridian-demo-git-security-phase1-baseline-headers-ahanafk2008.vercel.app';
const BYPASS_SECRET = process.env.VERCEL_BYPASS_SECRET;

const ROUTES = [
  { name: 'Login', path: '/login' },
  { name: 'Dashboard', path: '/dashboard' },
  { name: 'Customers List', path: '/customers' },
  { name: 'Projects List', path: '/projects' },
  { name: 'Properties List', path: '/properties' },
  { name: 'BMrs List', path: '/bmrs' },
  { name: 'Documents', path: '/documents' },
];

async function measurePage(page, url, name, isCold = true) {
  const startTime = Date.now();
  
  // Clear cache for cold load
  if (isCold) {
    await page.context().clearCookies();
    await page.evaluate(() => {
      caches.keys().then(names => names.forEach(name => caches.delete(name)));
    });
  }

  const navigationStart = Date.now();
  const response = await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
  const navigationEnd = Date.now();

  // Get Web Vitals
  const metrics = await page.evaluate(() => {
    return new Promise((resolve) => {
      new PerformanceObserver((list) => {
        const entries = list.getEntries();
        const metrics = {};
        entries.forEach(entry => {
          if (entry.entryType === 'navigation') {
            metrics.ttfb = entry.responseStart - entry.requestStart;
            metrics.domContentLoaded = entry.domContentLoadedEventEnd - entry.navigationStart;
            metrics.loadComplete = entry.loadEventEnd - entry.navigationStart;
          }
          if (entry.entryType === 'paint') {
            if (entry.name === 'first-contentful-paint') {
              metrics.fcp = entry.startTime;
            }
          }
          if (entry.entryType === 'largest-contentful-paint') {
            metrics.lcp = entry.startTime;
          }
        });
        // Give it a moment to collect entries
        setTimeout(() => resolve(metrics), 1000);
      }).observe({ type: 'navigation', buffered: true });
      new PerformanceObserver((list) => {
        const entries = list.getEntries();
        entries.forEach(entry => {
          if (entry.entryType === 'paint' && entry.name === 'first-contentful-paint') {
            // Already captured above
          }
        });
      }).observe({ type: 'paint', buffered: true });
      new PerformanceObserver((list) => {
        const entries = list.getEntries();
        entries.forEach(entry => {
          if (entry.entryType === 'largest-contentful-paint') {
            // Already captured above
          }
        });
      }).observe({ type: 'largest-contentful-paint', buffered: true });
    });
  });

  // Get resource timing
  const resources = await page.evaluate(() => {
    const resources = performance.getEntriesByType('resource');
    return resources.map(r => ({
      name: r.name,
      duration: r.duration,
      size: r.transferSize || 0,
      type: r.initiatorType
    }));
  });

  const totalDuration = navigationEnd - navigationStart;
  const ttfb = metrics.ttfb || 0;
  const fcp = metrics.fcp || 0;
  const lcp = metrics.lcp || 0;

  // JS execution time
  const jsTime = await page.evaluate(() => {
    const entries = performance.getEntriesByType('script');
    return entries.reduce((sum, s) => sum + s.duration, 0);
  });

  return {
    name,
    url,
    isCold,
    status: page.response()?.status() || 0,
    ttfb: Math.round(ttfb),
    fcp: Math.round(fcp),
    lcp: Math.round(lcp),
    domContentLoaded: Math.round(metrics.domContentLoaded || 0),
    loadComplete: Math.round(metrics.loadComplete || 0),
    totalNavigation: totalDuration,
    jsExecutionTime: Math.round(jsTime),
    resourceCount: resources.length,
    totalResourceSize: resources.reduce((sum, r) => sum + r.size, 0),
    jsResourceCount: resources.filter(r => r.type === 'script').length,
    cssResourceCount: resources.filter(r => r.type === 'link' || r.name.endsWith('.css')).length,
  };
}

async function runTests() {
  console.log('Starting performance tests...');
  console.log(`Base URL: ${BASE_URL}`);
  console.log(`Bypass secret configured: ${!!BYPASS_SECRET}`);

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    extraHTTPHeaders: {
      'x-vercel-protection-bypass': BYPASS_SECRET || '',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
    }
  });

  const page = await context.newPage();
  const results = [];

  // Test each route
  for (const route of ROUTES) {
    const url = `${BASE_URL}${route.path}`;
    console.log(`\n=== Testing ${route.name} (${route.path}) ===`);

    // Cold load
    console.log('  Cold load...');
    const coldResult = await measurePage(context, url, route.name, true);
    results.push(coldResult);
    console.log(`  Cold: TTFB=${coldResult.ttfb}ms, FCP=${coldResult.fcp}ms, LCP=${coldResult.lcp}ms, Total=${coldResult.totalNavigation}ms`);

    // Warm load (second visit)
    console.log('  Warm load...');
    const warmResult = await measurePage(context, url, route.name, false);
    results.push(warmResult);
    console.log(`  Warm: TTFB=${warmResult.ttfb}ms, FCP=${warmResult.fcp}ms, LCP=${warmResult.lcp}ms, Total=${warmResult.totalNavigation}ms`);
  }

  await browser.close();

  // Save results
  const report = {
    timestamp: new Date().toISOString(),
    baseUrl: BASE_URL,
    routes: ROUTES.map(r => r.name),
    results
  };

  fs.writeFileSync('performance-report.json', JSON.stringify(report, null, 2));
  console.log('\n=== Performance Report Saved ===');
  console.log(JSON.stringify(report, null, 2));

  // Print summary
  console.log('\n=== SUMMARY ===');
  ROUTES.forEach(route => {
    const cold = results.find(r => r.name === route.name && r.isCold);
    const warm = results.find(r => r.name === route.name && !r.isCold);
    if (cold && warm) {
      console.log(`${route.name}: Cold LCP=${cold.lcp}ms (${cold.totalNavigation}ms total) | Warm LCP=${warm.lcp}ms (${warm.totalNavigation}ms total)`);
    }
  });
}

runTests().catch(err => {
  console.error('Performance test failed:', err);
  process.exit(1);
});