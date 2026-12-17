# Project pages

Pages uses the same tabs as Overview. A job and its linked repos share one directory. Page routes carry the job key so the resolver opens the view on the job’s home. Each Changes row keeps its own repo key. Pages uses the focused Changes panel when it owns the checkout and fits. Otherwise the dialog checks the checkout again before opening a diff.

Add code uses the project’s existing link grant. After Add, Pages opens the repo through the navigation port. The frame finds its parent tab from the updated links.

The Pages slot starts the shared layout store. Changes in a project uses a separate star for each repo. A solo repo keeps the Changes shortcut. The old local cache can contribute dated star choices once, only for a writable local window. Follower windows read the host’s choices.

Beside thread reuses the mounted pane under the Work view. It needs one matching leaf and at least 866 pixels of pane space. A smaller window keeps one view at a time. Switching pages, closing the thread or covering the pane releases focus.

Overview and Activity match held Outbox rows by project and session. A result keeps its native thread reference for opening and its row position for Back. Search groups projects within a workspace by link or, without one, by folder relative to the checkout. File search checks every linked copy. Project results use the first reachable copy in workspace order.

The Code section follows the job pages. Each repo has one row for Changes, its star and, with write access, Remove. The layout store merges old stars with the host’s record on its first answer. Pin controls stay disabled until the host confirms write access.

Overview and Activity use `threadWorkspace` to assign a thread to one tab. For a send without a job, both follow the session ID across computers only when the ID has one owner. Search publishes the current checkout through `SearchFrame.location`. The shared search view uses that location to search Work and code together and leaves out the computer controls. Classic search has no frame.
