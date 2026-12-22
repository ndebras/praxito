# Secrets

No runtime secret is stored in clear, in GitHub or in the repository.

| Secret | Where | Used by | Rotation |
| --- | --- | --- | --- |
| `CLAUDE_CODE_OAUTH_TOKEN` | GitHub repository secret | `claude.yml` (owner's `@claude` only) | On expiry or doubt |
| `GITHUB_TOKEN` | Provided by GitHub per run | Fetching the release archive for production | Automatic |
| `DEPLOY_SSH_KEY_DEV` / `_PROD` | GitHub environment secrets (`dev` / `production`) | Deploy jobs | Yearly |
| `VPS_HOST`, `VPS_KNOWN_HOSTS` | GitHub repository secrets, to keep them out of the public logs | Deploy jobs | On server key change |
| Runtime secrets (`deploy/secrets.example.env`) | `deploy/secrets.{dev,prod}.env`, encrypted with SOPS + age | Decrypted on the VPS at deploy time | On incident; OAuth keys yearly |
| age environment keys | VPS only, `/etc/praxis/age-{dev,prod}.key` (root, 600), copy in the password manager | `praxito-deploy` | On incident |
| age admin key | The owner's workstations, `~/.config/sops/age/keys.txt`, copy in the password manager | Editing the secrets files | On incident |

## First setup

1. Run `deploy/vps/bootstrap.sh` on the VPS; note the two age public keys it prints.
2. On each workstation: `age-keygen -o ~/.config/sops/age/keys.txt` (once, then copy the
   same file to the other workstation through the password manager), and
   `age-keygen -y ~/.config/sops/age/keys.txt` for its public key.
3. Replace the placeholders in `.sops.yaml` with the three public keys.
4. Create the files: `sops deploy/secrets.dev.env` (opens an editor; use the names of
   `deploy/secrets.example.env`), same for `prod`. Commit through a pull request.

## Adding or changing a secret

```sh
sops deploy/secrets.prod.env        # edit in clear, saved encrypted
git commit -am "chore(secrets): rotate SMTP password" && git push   # then PR
```

The diff shows which keys changed, never their values. The next deploy applies it.
CI fails if a `secrets.*.env` file is not encrypted.

## Rotating a key

- **age environment key**: generate a new one on the VPS, update `.sops.yaml`, run
  `sops updatekeys deploy/secrets.<env>.env`, merge, then delete the old key.
- **SSH deploy key**: remove its line from `/home/deploy/.ssh/authorized_keys`, re-run
  `bootstrap.sh`, update the GitHub secret.
- **Leaked runtime secret**: revoke it at the provider first, then set the new value with `sops`.

## What Claude can and cannot do

Claude works through branches and pull requests only. `.claude/settings.json` denies
reading `.env` files, keys, `/etc/praxis/`, `~/.ssh/`, `~/.config/sops/` and running
`sops --decrypt`. Claude has no access to the age keys, so it cannot read the runtime secrets.
