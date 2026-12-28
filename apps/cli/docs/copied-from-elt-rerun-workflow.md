# Code copied from elt: the rerun of jobs that got no Mac

`.github/workflows/rerun-unstarted-jobs.yml` is a copy of the workflow of the same name in [ezzabuzaid/elt](https://github.com/ezzabuzaid/elt/tree/main/.github/workflows). This is the second copy. A third repository that needs it makes an extraction due, as an action in zukhruf. Until then, a fix in one copy is made in the other copy too, and the commit names both files.

- It follows the workflow `Release`, on each tag and each run by hand. elt's follows `Check and test` on `main`.
- It runs a job again up to 24 times, which is about six hours. elt does so three times. A release has two more jobs that need a Mac, one after the other, and nobody watches it.
