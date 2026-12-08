---
title: "Security Advisory: Pull Request Previews Cache Poisoning Attack"
date: 2026-12-05
author: Istora Mandiri
contributors: ["IstoraMandiri"]
tags: ["announcement", "development"]
excerpt: "A pull request does not need to be merged to run code in a project's build pipeline. We are sharing what happened to this website on 30 November 2026, what we changed, and what other open source projects can check. ethereumclassic.org was not changed and no action is needed from users."
---

Many open source projects automatically build a preview of every pull request, for convenient review of proposed changes. That convenience has a cost that is easy to overlook: the preview build runs code from the pull request before anyone has reviewed it. This website was recently on the receiving end of that, and we are publishing the details as a public service announcement so that other projects can check their own settings.

Nothing here calls for alarm. ethereumclassic.org was not changed and nobody needs to do anything. If you maintain a project that builds previews for outside pull requests, the [checklist below](#for-other-open-source-projects) is the part to read.

## Summary

On 30 November 2026, an outside GitHub account opened a series of pull requests against the repository for this website, [ethereumclassic.github.io](https://github.com/ethereumclassic/ethereumclassic.github.io). The pull requests were labelled as an "authorized security test". Nobody involved with the website authorized any such testing.

The pull requests were never merged. They did not need to be: the website's hosting provider, Netlify, automatically built a preview of each one, and those preview builds ran code supplied by the pull requests.

- **ethereumclassic.org was not changed.** The live site never served anything from these pull requests.
- **No visitors were affected, and no action is needed from users.** This website does not hold user accounts, funds, or private keys.
- **One credential was exposed and used:** an API key for the site's search service. It was used for nine write operations against the search index. The index has since been rebuilt in full from the site's own content, and the key has been replaced.
- **The gaps that allowed this have been closed.**

This incident concerns the website only. It has nothing to do with the Ethereum Classic network, protocol, or any client software.

## What happened

All times are UTC, on 30 November 2026.

| Time | Event |
| --- | --- |
| 12:04 | The account forks the website repository. |
| 12:05 to 14:04 | Six pull requests are opened (#1705 to #1710). Netlify builds a deploy preview for each. |
| Between 12:05 and 13:00 | Nine write operations are made to the site's search index using its API key. |
| 14:24 | The account posts comments on one pull request attempting to trigger automated merge bots. None are installed, so nothing happens. |

The pull requests did four things.

**They ran their own code in preview builds.** Several pull requests replaced the site's build command with their own scripts, which collected details about the build environment.

**They used the search service's API key.** This site's search is provided by Algolia, a third-party service. The key that allows the site to update its search index was available to preview deployments, and the pull requests deployed serverless functions that read it. The details are [set out below](#what-was-done-with-the-search-key).

**They tampered with a shared build cache.** One build modified an installed dependency so that the change was saved to Netlify's dependency cache. Later preview builds, including one for a pull request that changed only a text file, restored the modified dependency and ran it. This deployed a small command-running function on three preview URLs. The apparent goal was for the same thing to happen in a production build.

**They copied a GitHub token from the build environment.** To fetch the repository, Netlify's build machine holds a short-lived access token issued to the Netlify GitHub App. One pull request copied this token and used it to call the GitHub API. The token was valid for this repository only and expired after one hour. The Netlify app has read-only access to code, so the token could not push commits, merge pull requests, or change repository settings. The app can write comments, pull request details, commit statuses, and checks, so the token could have been used to post as the Netlify bot or to mark a commit as passing its deploy check. We found no sign that it was: every action by the Netlify bot in that hour matches a normal preview deployment.

## What was and was not affected

**Not affected**

- ethereumclassic.org and its content.
- Visitors to the website.
- The website's source code. Nothing was merged or pushed.
- The Ethereum Classic network, clients, and other repositories.

**Affected**

- **Preview deployments.** Unauthorized code ran in preview builds, and three preview URLs under `netlify.app` hosted a function placed there by the pull requests. These were preview addresses, not ethereumclassic.org.
- **The search API key.** It was exposed and used for nine write operations. Afterwards we checked the records, rules, synonyms, settings, and API keys in the search account and found nothing left behind: no test records, no added keys, and every result pointing to a page on this site. All search indices were then rebuilt from scratch from the site's content, which discards anything that had been written to them. Site search displays results as plain text, so a search record could not have run code in a visitor's browser.

**Not known**

- Whether production builds shared the tampered cache. No production build ran between the tampering and the cache being cleared, so the question never became practical.
- Whether Netlify narrows the token further than the permissions of its GitHub App. The description above is the most the token could have done.
- Exactly what the nine writes contained. The provider's request logs for that day were no longer available, so the figures above come from usage counts and index timestamps. The published code wrote and removed its own test record, but we cannot rule out that an existing search record was altered between 30 November and the rebuild on 4 December.

## What was done with the search key

This is everything we can establish about how the search key was used, from the code in the pull request and from the search provider's usage figures. All times are UTC on 30 November 2026.

**12:09 to 12:13.** Two functions were added that checked whether the key was present and, if so, used it to list the names of the site's search indices.

**12:23.** A third function was added, described by its author as a "reversible write/read/cleanup probe". It was live on a preview address by 12:25 and could be told to do four things:

- **Write, check, and remove a test record.** The record was titled "SEC65346 TEST", was described as an "authorized pentest marker record", and linked to ethereumclassic.org with a tracking parameter. Its text held a unique marker word and a fragment of HTML containing a script, to see whether search results would display it as written. The function then read the record back, searched for the marker with both the private key and the site's public search key, ran the ordinary public search "ethereum classic" to see whether the record showed up among real results, deleted the record, and confirmed it was gone.
- **List the search indices.**
- **Read the main index's settings.**
- **Return the key itself** to whoever called the function. We therefore treat the key as having been copied.

**12:00 to 13:00, as recorded by the search provider:**

| Operation | Count |
| --- | --- |
| Whole-record writes | 7 |
| Partial record updates | 2 |
| Single-record reads | 19 |
| Direct search queries | 18 |
| Changes to settings, rules, or synonyms | 0 |
| API keys listed, created, or changed | 0 |

The index was last modified at 12:29. No writes were recorded on any later day until we rebuilt it.

Two things do not line up with the published code. The function never makes a partial update, yet two were recorded, and the number of reads is not a multiple of what one test run produces. The likeliest explanation is that the key was also used directly, outside the function.

A partial update changes some fields of one record, and the provider's request logs that would show which record and which fields were no longer available to us. What we can say is this:

- Both updates were made to the main site index, in the same five minutes as the test record, between 12:25 and 12:29.
- They did not add or remove any record. The index held 2,917 records before we rebuilt it and 2,917 after.
- They did not change any record's title or address. We saved those for every record on 4 December, before the rebuild, and they match the rebuilt index exactly.
- No record contained the marker text used in the test record. We searched the index for it on 4 December, before the rebuild, and found nothing.

That leaves one possibility we cannot exclude: that the body text of up to two existing records was altered, with different wording, for the four days before the rebuild. The more likely reading is that both updates were made to the attacker's own test record, which was then deleted.

Site search shows results as plain text, so the HTML in the test record could not have run in a visitor's browser. A test record could have appeared in search results for the few minutes it existed.

## What we did

The activity was found on 4 December 2026, and the following was completed the same day.

- Netlify now requires approval from a team member before it builds a pull request from an outside fork.
- The build cache was cleared, and the production site was rebuilt from scratch. The rebuild installed every dependency fresh and deployed no functions.
- All preview deployments from the pull requests were deleted, and the pull requests were closed.
- The GitHub account that opened the pull requests was blocked from the repository and reported to GitHub.
- All search indices were rebuilt from the site's content.
- The search API key was replaced, along with the other keys that had write access to the search index.
- The website build now uses a search key that is limited to the indices it needs and is available to production builds only.

On 6 December we also changed the repository so that its required deploy check only counts when it is reported by the Netlify app itself. Before, a passing result was accepted from any source, including a copied token like the one described above.

## A risk the industry is closing

Running code from unreviewed pull requests is a known class of risk, and the platforms that host open source projects are tightening their defaults against it. Since 2 December 2026, GitHub refuses to start `pull_request_target` workflows on public repositories unless an Actions policy explicitly allows the event. That trigger runs a workflow with the base repository's permissions in response to a pull request from anyone, and GitHub's guidance on [using it securely](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target) describes the same hazards we met here, including build cache poisoning.

Netlify made a matching change two weeks before our incident. On 16 November 2026 it [changed its default](https://www.netlify.com/changelog/2026-11-16-untrusted-deploys-policy/) so that previews of pull requests from forks wait for a team member's approval before they build. Projects that had earlier chosen a different setting, as ours had, kept it.

Our incident did not involve GitHub Actions. It happened in the preview builds of our hosting provider, two days before that change took effect. The underlying problem is the same in both places: a pull request from a stranger caused code to run inside a project's own infrastructure. Defaults that were reasonable a few years ago are being revisited, and projects that set up their pipelines some time ago, as we did, may be relying on settings that are no longer considered safe.

## Why this was possible

Two settings combined to make this possible.

1. **Previews were built automatically for outside pull requests.** The site used Netlify's "build without sensitive variables" policy, which builds pull requests from forks without approval and withholds secrets from the build.
2. **A write-capable key was available to preview deployments.** The search API key was configured for every deploy context, not only for production. Although it was withheld from the build itself, a function deployed by the preview was still able to read it.

Either one alone would have limited the damage. Requiring approval would have prevented the builds, and scoping the key to production would have left nothing worth reading.

Both settings date from before the safer options existed. The search key was added in late 2021. At that time a Netlify environment variable applied to every kind of deployment and was readable by builds and functions alike. The ability to limit a variable to production, or to builds only, [arrived in 2022](https://www.netlify.com/blog/scopes-and-contextual-values-for-environment-variables/), and variables created before then kept their original, unrestricted reach unless someone changed them. We did not revisit ours when those controls arrived, and we should have. A configuration can be correct on the day it is made and fall behind as the platform around it adds controls. Keeping up with those changes is our responsibility, and we are adding them to our alerts system so that the next one prompts a review.

## For other open source projects

If your project builds previews for pull requests from forks, on any hosting provider, these are worth checking.

- **Require approval before building pull requests from people outside your team.** A preview build runs whatever the pull request tells it to.
- **Give previews no secrets.** Scope every write-capable key to production builds only, and check that the restriction covers serverless functions as well as the build.
- **Prefer narrowly scoped keys over full-access keys.** A key limited to the resources a build needs cannot be used for anything else if it leaks.
- **Treat build caches as untrusted after an unreviewed build.** If outside code has run in your pipeline, clear the cache before your next production build.
- **Review `pull_request_target` workflows if you use GitHub Actions.** Prefer the `pull_request` trigger wherever a workflow does not need secrets. GitHub now blocks `pull_request_target` on public repositories by default, so workflows that depend on it will also have stopped running.
- **Pin required checks to the app that reports them.** If a branch requires a status check, make sure it only counts when it comes from the expected app, so that another token with status access cannot report a pass.
- **Revisit settings that predate newer controls.** Secrets and policies configured years ago may still have the reach they were given then. Check them against what your provider offers today.
- **Do not rely on labels.** These pull requests described themselves as authorized tests and asked not to be merged. Neither statement made them safe to build.

## Contact

If you have information about this incident, or wish to report a security issue with this website, please contact the maintainers privately before disclosing it publicly, for example through the repository's [security advisories](https://github.com/ethereumclassic/ethereumclassic.github.io/security/advisories/new) page.
