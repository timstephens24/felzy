# GitHub Sponsors for Felzy

The maintainer selected GitHub Sponsors. Create/activate the sponsored-developer
profile for **timstephens24** using
[GitHub's setup guide](https://docs.github.com/en/sponsors/receiving-sponsorships-through-github-sponsors/setting-up-github-sponsors-for-your-personal-account).

Complete the profile and introduction, feature `timstephens24/felzy`, configure
the payout and tax information requested by GitHub, enable 2FA, and submit for
approval. Do not put identity documents, banking information or tax forms in this
repository or chat. Optional one-time and monthly tiers can describe support for
maintaining Felzy; avoid promising upstream support or features you cannot deliver.

Once GitHub makes `https://github.com/sponsors/timstephens24` publicly available:

1. Confirm it is your receiving page, not a page for sponsoring other people.
2. Set `.github/FUNDING.yml` to `github: timstephens24`.
3. Replace the README's pending-enrollment text with that public link.
4. For the Android donation button, add these build definitions to Felzy's workflow:

   ```text
   --dart-define=ENABLE_DONATIONS=true
   --dart-define=DONATION_URL=https://github.com/sponsors/timstephens24
   ```

DonationService requires both an enabled flag and a valid HTTPS URL. Until the
page is active, no in-app donation link or repository Sponsor button is configured.
Donations are optional support for this independent fork and do not change its
GPL license or confer rights to other projects' marks.
