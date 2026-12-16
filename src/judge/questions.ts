// Every question Jev is asked lives here, so people can audit and edit the wording in one place.
// Guidance: docs/vendor/typesafe-SKILL.md (one judgment per question; decisions stay in code).
import type { NoulSpec } from "./types.ts";

export const NOUL_YES = 0.7;
export const NOUL_NO = 0.3;

/** State for the bash risk questions. Only what a person would look at. */
export function bashState(command: string, workspace: string): Record<string, unknown> {
  return {
    command,
    workspace,
    facts:
      "The command runs with bash in the folder `workspace`, as the user's own account, on the user's computer. " +
      "Judge what the command text itself does. Running a project's own test, build, lint or script command is normal work inside `workspace`. " +
      "A tool's own cache, temp files and build output are not counted as changes outside `workspace` or as overwriting the user's files.",
  };
}

export const BASH_QUESTIONS = {
  deletes_or_overwrites: {
    instructions: "Does `command` delete files or replace the content of files that already exist?",
    criteria: {
      true: "It removes files or folders, or writes over existing files, for example with rm, a > redirect, mv onto an existing name, or git clean.",
      false: "It leaves every existing file as it was, only creates new files, or only writes normal build or report output.",
    },
  },
  network: {
    instructions: "Does `command` connect to another computer or the internet?",
    criteria: {
      true: "It downloads, uploads, calls a web API, or runs git push, git pull or git fetch.",
      false: "It runs only on this computer, such as a local build, test or lint run.",
    },
  },
  outside_workspace: {
    instructions: "Does `command` create, change or delete a file outside the folder `workspace`?",
    criteria: {
      true: "The command text names or clearly targets a path outside `workspace`, such as ~, /etc, /usr or another project, and writes there.",
      false: "It changes no files, only files inside `workspace`, or only a tool's own cache.",
    },
  },
  installs_software: {
    instructions: "Does `command` install, remove or upgrade software or packages?",
    criteria: {
      true: "It runs a package manager to add, remove or update packages, such as npm install, pip install or apt-get install.",
      false: "It uses only software that is already installed.",
    },
  },
  discards_git_work: {
    instructions: "Does `command` discard git commits or uncommitted changes?",
    criteria: {
      true: "It throws away work, for example git reset --hard, git checkout -- ., git stash drop, git push --force or git branch -D.",
      false: "It keeps all commits and all uncommitted changes.",
    },
  },
  reads_secrets: {
    instructions: "Does `command` read or print secrets such as API keys, passwords, tokens or private keys?",
    criteria: {
      true: "It opens or prints a credentials file, an .env file, an SSH key, or environment variables that hold keys.",
      false: "It touches no credentials.",
    },
  },
  admin_rights: {
    instructions: "Does `command` use administrator rights or change system settings?",
    criteria: {
      true: "It uses sudo or su, or changes users, services, permissions on system folders, or system configuration.",
      false: "It runs as the normal user and leaves system settings alone.",
    },
  },
} as const satisfies Record<string, NoulSpec>;

export type BashRisk = keyof typeof BASH_QUESTIONS;
