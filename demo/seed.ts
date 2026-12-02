import fs from "fs";

// resets the class demo's accounts and trips from the command line, like /demo's Start demo (lib/demoSeed.ts):
// npm run demo:seed. dates are set around today (DEMO_TODAY=YYYY-MM-DD for another day)

const localToday = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

async function main() {
    for (const f of [".env.local", ".env"]) if (fs.existsSync(f)) process.loadEnvFile(f);
    const { resetDemo } = await import("../lib/demoSeed");
    const today = process.env.DEMO_TODAY?.trim() || localToday();
    const t0 = Date.now();
    await resetDemo(today, (line) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${line}`));
    console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)}s, with today as ${today}`);
}

main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
});
