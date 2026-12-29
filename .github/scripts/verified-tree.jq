# Only a successful push to another branch of this repository can vouch for
# a tree. Never chain through a default-branch run that reused a result.
first(.workflow_runs[]
  | select(.event == "push" and .status == "completed" and .conclusion == "success")
  | select(.head_repository.full_name == $repo and .path == ".github/workflows/ci.yml")
  | select(.head_branch and .head_branch != $branch)
  | select(.head_commit.tree_id == $tree and ($tree | test("^[0-9a-f]{40}$")))
  | select((.created_at | fromdateiso8601) >= $since)
  | .id | numbers) // empty
