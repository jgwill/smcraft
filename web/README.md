# stateloom web designer (source)

The source of the designer published as `@miadi/stateloom-web` (the prebuilt package is
`../web-dist/`). A `?doc=` path opens by its extension: a `.smdf.json` in the state designer, a
`.erdf.json` in the ERD workspace, a `.sqdf.json` in the sequence workspace, a `.sysdf.json` as
the system map, and a `.dmdf.json` in the decision workspace, which draws the model and does not
edit it yet (Spec 85). The stage (Spec 83) and the Talk dock (Spec 84) sit on every board.

This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:4598](http://localhost:4598) with your browser to see the result
(4598 is the stateloom canvas port; the hub lives beside it on 4599).

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
