# Project pages

Pages uses the same tabs as Overview. A job and its linked repos share one directory. Page routes carry the job key so the resolver opens the view on the job’s home. Each Changes row keeps its own repo key. Pages uses the focused Changes panel when it owns the checkout and fits. Otherwise the dialog checks the checkout again before opening a diff.

Add repo uses the project’s existing link grant. After Add, Pages opens the repo through the navigation port. The frame finds its parent tab from the updated links.

The Pages slot starts the shared layout store. Changes in a project uses a separate star for each repo. A solo repo keeps the Changes shortcut. The old local cache can contribute dated star choices once, only for a writable local window. Follower windows read the host’s choices.

Beside thread reuses the mounted pane under the Work view. It needs one matching leaf and at least 866 pixels of pane space. A smaller window keeps one view at a time. Switching pages, closing the thread or covering the pane releases focus.

Overview and Activity match held Outbox rows by project and session. A result keeps its native thread reference for opening and its row position for Back. Search groups projects within a workspace by link or, without one, by folder relative to the checkout. File search checks every linked copy. Project results use the first reachable copy in workspace order.

The Repos section follows the job pages. Each repo has one row for Changes, its star and, with write access, Remove. The layout store merges old stars with the host’s record on its first answer. Pin controls stay disabled until the host confirms write access.

Overview and Activity use `threadWorkspace` to assign a thread to one tab. For a send without a job, both follow the session ID across computers only when the ID has one owner. Search publishes the current checkout through `SearchFrame.location`. The shared search view uses that location to search Work and code together and leaves out the computer controls. Classic search has no frame.

Project pages open beside the current thread when there is room. Each window remembers that choice by job key. Resizing keeps the choice. On smaller screens, Return to thread closes the page.

A project thread works in a private checkout. Changes checks the thread’s project and computer against the repo, reads its git index on that connection and opens the diff there. The shared Changes panel still serves the ordinary checkout. When a new split would crowd the thread, or the project has Beside thread turned off, the diff opens as a read-only preview with Return to thread.

Project settings and first-send placement are described in [Project view](../project/README.md). The directory and settings use the same CodeSection for linking and removing repos.

The split preference lives in this window’s local storage under `docket.beside.<job key>`. Other windows keep their own choice. Project settings replaces Pages while open. When the home cannot answer, Files and Code share one Retry.
