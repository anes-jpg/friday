use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};

pub(crate) fn validate_folder_name(name: &str) -> Result<(), String> {
    if name.is_empty()
        || name.trim() != name
        || name == "."
        || name == ".."
        || name.ends_with('.')
        || name.encode_utf16().count() > 255
        || name.chars().any(|character| {
            character.is_control()
                || matches!(
                    character,
                    '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'
                )
        })
    {
        return Err("Use one valid folder name without path separators, surrounding spaces, or a trailing dot".into());
    }

    // Windows device names remain reserved even with an extension (for example CON.txt).
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .trim_end()
        .to_ascii_uppercase();
    let numbered_device = stem
        .strip_prefix("COM")
        .or_else(|| stem.strip_prefix("LPT"))
        .is_some_and(|number| {
            matches!(
                number,
                "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            )
        });
    if matches!(
        stem.as_str(),
        "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$" | "CLOCK$"
    ) || numbered_device
    {
        return Err("Choose a folder name that is not a reserved Windows device name".into());
    }
    Ok(())
}

fn scaffold_destination(project_name: &str, target_directory: &str) -> Result<PathBuf, String> {
    validate_folder_name(project_name)?;
    if target_directory.is_empty() || target_directory.trim() != target_directory {
        return Err("Provide a target folder without surrounding spaces".into());
    }
    let base_path = Path::new(target_directory);
    for component in base_path.components() {
        match component {
            Component::Normal(name) => {
                validate_folder_name(name.to_str().ok_or("Target folder is not valid Unicode")?)?
            }
            Component::ParentDir => {
                return Err("Use a target folder without parent-directory traversal (..)".into())
            }
            Component::Prefix(_) if !base_path.has_root() => {
                return Err("Use an absolute drive path or an ordinary relative folder".into())
            }
            _ => {}
        }
    }
    let project_dir = if base_path.file_name().and_then(|name| name.to_str()) == Some(project_name)
    {
        base_path.to_path_buf()
    } else {
        base_path.join(project_name)
    };
    if project_dir.is_absolute() {
        Ok(project_dir)
    } else {
        Ok(std::env::current_dir()
            .map_err(|error| format!("Cannot resolve the project folder: {error}"))?
            .join(project_dir))
    }
}

// Never truncate an existing file, including one created after the destination was reserved.
fn write_scaffold_file(path: impl AsRef<Path>, contents: impl AsRef<[u8]>) -> std::io::Result<()> {
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?;
    file.write_all(contents.as_ref())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredRepoInfo {
    pub id: String,
    pub name: String,
    pub path: String,
    pub framework: String,
    pub package_manager: String,
    pub git_branch: Option<String>,
    pub last_modified: String,
    pub has_uncommitted_changes: bool,
    pub dependencies_count: usize,
}

pub struct ScaffoldEngine;

impl ScaffoldEngine {
    /// Discovers existing repositories on the user's Desktop or common project directories
    pub fn scan_desktop_repositories() -> Vec<DiscoveredRepoInfo> {
        let mut results = Vec::new();

        // Candidates: Desktop, and user profile
        let mut search_roots = Vec::new();
        if let Some(user_profile) = std::env::var_os("USERPROFILE") {
            let desktop = PathBuf::from(&user_profile).join("Desktop");
            if desktop.exists() {
                search_roots.push(desktop);
            }
        }

        for root in search_roots {
            let entries = match fs::read_dir(&root) {
                Ok(e) => e,
                Err(_) => continue,
            };

            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_dir() {
                    continue;
                }

                // Skip system and hidden folders
                let folder_name = match path.file_name().and_then(|n| n.to_str()) {
                    Some(name) => {
                        if name.starts_with('.')
                            || name == "node_modules"
                            || name == "dist"
                            || name == "target"
                        {
                            continue;
                        }
                        name.to_string()
                    }
                    None => continue,
                };

                // Check if this directory looks like a software project
                let has_git = path.join(".git").exists();
                let pkg_json_path = path.join("package.json");
                let cargo_path = path.join("Cargo.toml");
                let pyproject_path = path.join("pyproject.toml");
                let req_path = path.join("requirements.txt");

                if !has_git
                    && !pkg_json_path.exists()
                    && !cargo_path.exists()
                    && !pyproject_path.exists()
                    && !req_path.exists()
                {
                    continue;
                }

                let mut framework = "Generic Project".to_string();
                let mut package_manager = "npm".to_string();
                let mut dep_count = 0;

                // Inspect package.json if present
                if pkg_json_path.exists() {
                    if let Ok(content) = fs::read_to_string(&pkg_json_path) {
                        if let Ok(json) = serde_json::from_str::<serde_json::Value>(&content) {
                            let mut deps = Vec::new();
                            if let Some(d) = json.get("dependencies").and_then(|v| v.as_object()) {
                                dep_count += d.len();
                                for k in d.keys() {
                                    deps.push(k.as_str());
                                }
                            }
                            if let Some(d) = json.get("devDependencies").and_then(|v| v.as_object())
                            {
                                dep_count += d.len();
                                for k in d.keys() {
                                    deps.push(k.as_str());
                                }
                            }

                            if deps.iter().any(|&d| d == "next") {
                                framework = "Next.js".to_string();
                            } else if path.join("src-tauri").exists()
                                || deps.iter().any(|&d| d.starts_with("@tauri-apps"))
                            {
                                framework = "Tauri Desktop".to_string();
                            } else if deps.iter().any(|&d| d == "vite") {
                                framework = if deps.iter().any(|&d| d == "react") {
                                    "React + Vite".to_string()
                                } else {
                                    "Vite".to_string()
                                };
                            } else if deps.iter().any(|&d| d == "react") {
                                framework = "React".to_string();
                            } else if deps
                                .iter()
                                .any(|&d| d == "express" || d == "hono" || d == "fastify")
                            {
                                framework = "Node Backend".to_string();
                            } else {
                                framework = "JavaScript/TypeScript".to_string();
                            }
                        }
                    }

                    // Detect package manager
                    if path.join("bun.lock").exists() || path.join("bun.lockb").exists() {
                        package_manager = "bun".to_string();
                    } else if path.join("pnpm-lock.yaml").exists() {
                        package_manager = "pnpm".to_string();
                    } else if path.join("yarn.lock").exists() {
                        package_manager = "yarn".to_string();
                    } else {
                        package_manager = "npm".to_string();
                    }
                } else if cargo_path.exists() {
                    framework = if path.join("src-tauri").exists() {
                        "Tauri App".to_string()
                    } else {
                        "Rust Crate".to_string()
                    };
                    package_manager = "cargo".to_string();
                    dep_count = 12;
                } else if pyproject_path.exists() || req_path.exists() {
                    framework = "Python".to_string();
                    package_manager = "pip".to_string();
                    dep_count = 6;
                }

                // Check git branch
                let mut git_branch = None;
                let head_path = path.join(".git").join("HEAD");
                if head_path.exists() {
                    if let Ok(head_str) = fs::read_to_string(&head_path) {
                        let trimmed = head_str.trim();
                        if let Some(branch) = trimmed.strip_prefix("ref: refs/heads/") {
                            git_branch = Some(branch.to_string());
                        } else if !trimmed.is_empty() {
                            git_branch = Some(trimmed.chars().take(7).collect());
                        }
                    }
                }

                // Check uncommitted changes if Git exists
                let mut has_uncommitted_changes = false;
                if has_git {
                    #[cfg(target_os = "windows")]
                    use std::os::windows::process::CommandExt;
                    let mut cmd = std::process::Command::new("git");
                    cmd.args(["-C", &path.to_string_lossy(), "status", "--porcelain"]);
                    #[cfg(target_os = "windows")]
                    cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
                    if let Ok(output) = cmd.output() {
                        has_uncommitted_changes = !output.stdout.is_empty();
                    }
                }

                // Last modified
                let last_modified = entry
                    .metadata()
                    .and_then(|m| m.modified())
                    .ok()
                    .and_then(|time| std::time::SystemTime::now().duration_since(time).ok())
                    .map(|dur| {
                        let hours = dur.as_secs() / 3600;
                        if hours < 24 {
                            "Today".to_string()
                        } else {
                            let days = hours / 24;
                            if days == 1 {
                                "Yesterday".to_string()
                            } else {
                                format!("{days}d ago")
                            }
                        }
                    })
                    .unwrap_or_else(|| "Recent".to_string());

                let id = format!("repo-{}", folder_name.to_lowercase().replace(' ', "-"));

                results.push(DiscoveredRepoInfo {
                    id,
                    name: folder_name,
                    path: path.to_string_lossy().to_string(),
                    framework,
                    package_manager,
                    git_branch,
                    last_modified,
                    has_uncommitted_changes,
                    dependencies_count: dep_count,
                });
            }
        }

        results
    }

    /// Scaffolds a new project using deterministic local archetypes (Zero Token Burn)
    pub fn scaffold_archetype(
        archetype: &str,
        project_name: &str,
        target_directory: &str,
    ) -> Result<String, String> {
        let project_dir = scaffold_destination(project_name, target_directory)?;
        let parent = project_dir
            .parent()
            .ok_or("The project folder needs a parent directory")?;
        fs::create_dir_all(parent)
            .map_err(|error| format!("Cannot create the parent folder: {error}"))?;
        fs::create_dir(&project_dir).map_err(|error| {
            if error.kind() == std::io::ErrorKind::AlreadyExists {
                format!("Project folder already exists: {}. Choose a new name or attach the existing folder instead.", project_dir.display())
            } else {
                format!("Cannot create project folder {}: {error}", project_dir.display())
            }
        })?;

        let result = match archetype {
            "better-t-stack" => Self::scaffold_better_t_stack(&project_dir, project_name),
            "react-bits-vite" => Self::scaffold_react_bits_vite(&project_dir, project_name),
            "python-mcp-agent" => Self::scaffold_python_mcp(&project_dir, project_name),
            "rust-tauri-operator" => Self::scaffold_rust_tauri(&project_dir, project_name),
            _ => Self::scaffold_generic_workspace(&project_dir, project_name),
        };
        result.map_err(|error| format!("Scaffolding stopped in {}: {error}. Partial output has been kept; inspect it and choose a new folder before retrying.", project_dir.display()))
    }

    fn scaffold_better_t_stack(dir: &Path, name: &str) -> Result<String, String> {
        // Scaffolds a complete Better-T-Stack workspace (Next.js + TanStack + Hono + Drizzle + Better Auth)
        let package_json = serde_json::json!({
            "name": name,
            "version": "0.1.0",
            "private": true,
            "scripts": {
                "dev": "next dev",
                "build": "next build",
                "start": "next start",
                "lint": "next lint",
                "db:generate": "drizzle-kit generate",
                "db:migrate": "drizzle-kit migrate"
            },
            "dependencies": {
                "@tanstack/react-query": "^5.60.0",
                "better-auth": "^1.0.0",
                "drizzle-orm": "^0.36.0",
                "hono": "^4.6.0",
                "next": "^15.0.0",
                "react": "^19.0.0",
                "react-dom": "^19.0.0",
                "zod": "^3.23.8",
                "lucide-react": "^0.460.0",
                "clsx": "^2.1.1",
                "tailwind-merge": "^2.5.4"
            },
            "devDependencies": {
                "@types/node": "^22.0.0",
                "@types/react": "^19.0.0",
                "@types/react-dom": "^19.0.0",
                "drizzle-kit": "^0.28.0",
                "postcss": "^8.4.40",
                "tailwindcss": "^3.4.10",
                "typescript": "^5.6.0"
            }
        });

        write_scaffold_file(
            dir.join("package.json"),
            serde_json::to_string_pretty(&package_json).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;

        let tsconfig = serde_json::json!({
            "compilerOptions": {
                "target": "ES2022",
                "lib": ["dom", "dom.iterable", "esnext"],
                "allowJs": true,
                "skipLibCheck": true,
                "strict": true,
                "noEmit": true,
                "esModuleInterop": true,
                "module": "esnext",
                "moduleResolution": "bundler",
                "resolveJsonModule": true,
                "isolatedModules": true,
                "jsx": "preserve",
                "incremental": true,
                "plugins": [{ "name": "next" }],
                "paths": { "@/*": ["./src/*"] }
            },
            "include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
            "exclude": ["node_modules"]
        });

        write_scaffold_file(
            dir.join("tsconfig.json"),
            serde_json::to_string_pretty(&tsconfig).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;

        let gitignore = "node_modules\n.next\n.env\n.env.local\ndist\n*.tsbuildinfo\n";
        write_scaffold_file(dir.join(".gitignore"), gitignore).map_err(|e| e.to_string())?;

        let env_example = "DATABASE_URL=\"file:./local.db\"\nBETTER_AUTH_SECRET=\"super-secret-key-change-in-prod\"\nBETTER_AUTH_URL=\"http://localhost:3000\"\n";
        write_scaffold_file(dir.join(".env.example"), env_example).map_err(|e| e.to_string())?;

        let readme = format!(
            "# {}\n\nFull-stack type-safe application scaffolded via **FRIDAY** and **Better-T-Stack**.\n\n## Architecture\n- **Framework**: Next.js 15 App Router\n- **API**: Hono API route handlers\n- **Query**: TanStack Query v5\n- **Database**: Drizzle ORM\n- **Authentication**: Better Auth\n- **Styling**: Tailwind CSS\n\n## Quick Start\n```bash\npnpm install\npnpm dev\n```\n",
            name
        );
        write_scaffold_file(dir.join("README.md"), readme).map_err(|e| e.to_string())?;

        let next_config = "import type { NextConfig } from 'next';\n\nconst nextConfig: NextConfig = {\n  reactStrictMode: true,\n};\n\nexport default nextConfig;\n";
        write_scaffold_file(dir.join("next.config.ts"), next_config).map_err(|e| e.to_string())?;

        let tailwind_config = "import type { Config } from 'tailwindcss';\n\nconst config: Config = {\n  content: [\n    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',\n    './src/components/**/*.{js,ts,jsx,tsx,mdx}',\n    './src/app/**/*.{js,ts,jsx,tsx,mdx}',\n  ],\n  theme: {\n    extend: {},\n  },\n  plugins: [],\n};\nexport default config;\n";
        write_scaffold_file(dir.join("tailwind.config.ts"), tailwind_config)
            .map_err(|e| e.to_string())?;

        let postcss_config = "module.exports = {\n  plugins: {\n    tailwindcss: {},\n    autoprefixer: {},\n  },\n};\n";
        write_scaffold_file(dir.join("postcss.config.js"), postcss_config)
            .map_err(|e| e.to_string())?;

        let src_dir = dir.join("src");
        fs::create_dir_all(&src_dir).map_err(|e| e.to_string())?;

        // TanStack Query Provider
        let providers_dir = src_dir.join("providers");
        fs::create_dir_all(&providers_dir).map_err(|e| e.to_string())?;
        let query_provider_tsx = "\"use client\";\n\nimport { QueryClient, QueryClientProvider } from \"@tanstack/react-query\";\nimport { useState } from \"react\";\n\nexport function QueryProvider({ children }: { children: React.ReactNode }) {\n  const [queryClient] = useState(() => new QueryClient());\n  return (\n    <QueryClientProvider client={queryClient}>\n      {children}\n    </QueryClientProvider>\n  );\n}\n";
        write_scaffold_file(providers_dir.join("query-provider.tsx"), query_provider_tsx)
            .map_err(|e| e.to_string())?;

        // App Router
        let app_dir = src_dir.join("app");
        fs::create_dir_all(&app_dir).map_err(|e| e.to_string())?;

        let globals_css = "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n\n:root {\n  color-scheme: dark;\n}\n";
        write_scaffold_file(app_dir.join("globals.css"), globals_css).map_err(|e| e.to_string())?;

        let page_tsx = "export default function Page() {\n  return (\n    <main className=\"flex min-h-screen flex-col items-center justify-center p-8 bg-neutral-950 text-white font-sans\">\n      <div className=\"max-w-xl text-center space-y-4\">\n        <div className=\"inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-mono\">\n          Better-T-Stack Workspace Ready\n        </div>\n        <h1 className=\"text-4xl font-bold tracking-tight text-white\">Next.js 15 + Hono + Drizzle</h1>\n        <p className=\"text-neutral-400 text-sm leading-relaxed\">\n          Scaffolded deterministically by FRIDAY Desktop Operator. Speak or type in FRIDAY to construct your features.\n        </p>\n      </div>\n    </main>\n  );\n}\n";
        write_scaffold_file(app_dir.join("page.tsx"), page_tsx).map_err(|e| e.to_string())?;

        let layout_tsx = "import type { Metadata } from \"next\";\nimport { QueryProvider } from \"@/providers/query-provider\";\nimport \"./globals.css\";\n\nexport const metadata: Metadata = {\n  title: \"Better-T-Stack App\",\n  description: \"Scaffolded with FRIDAY\",\n};\n\nexport default function RootLayout({ children }: { children: React.ReactNode }) {\n  return (\n    <html lang=\"en\">\n      <body className=\"antialiased bg-neutral-950 text-white\">\n        <QueryProvider>{children}</QueryProvider>\n      </body>\n    </html>\n  );\n}\n";
        write_scaffold_file(app_dir.join("layout.tsx"), layout_tsx).map_err(|e| e.to_string())?;

        // Server / Hono
        let server_dir = src_dir.join("server");
        fs::create_dir_all(&server_dir).map_err(|e| e.to_string())?;
        let hono_ts = "import { Hono } from \"hono\";\n\nexport const app = new Hono().basePath(\"/api\");\n\napp.get(\"/health\", (c) => {\n  return c.json({ status: \"ok\", timestamp: Date.now() });\n});\n";
        write_scaffold_file(server_dir.join("index.ts"), hono_ts).map_err(|e| e.to_string())?;

        // DB / Drizzle Schema
        let db_dir = src_dir.join("db");
        fs::create_dir_all(&db_dir).map_err(|e| e.to_string())?;
        let schema_ts = "import { sqliteTable, text, integer } from \"drizzle-orm/sqlite-core\";\n\nexport const users = sqliteTable(\"users\", {\n  id: text(\"id\").primaryKey(),\n  name: text(\"name\").notNull(),\n  email: text(\"email\").notNull().unique(),\n  createdAt: integer(\"created_at\", { mode: \"timestamp\" }).notNull(),\n});\n";
        write_scaffold_file(db_dir.join("schema.ts"), schema_ts).map_err(|e| e.to_string())?;

        // Lib / Auth
        let lib_dir = src_dir.join("lib");
        fs::create_dir_all(&lib_dir).map_err(|e| e.to_string())?;
        let auth_ts = "import { betterAuth } from \"better-auth\";\n\nexport const auth = betterAuth({\n  secret: process.env.BETTER_AUTH_SECRET || \"dev-secret\",\n});\n";
        write_scaffold_file(lib_dir.join("auth.ts"), auth_ts).map_err(|e| e.to_string())?;

        Ok(format!(
            "Successfully scaffolded Better-T-Stack workspace at {}",
            dir.display()
        ))
    }

    fn scaffold_react_bits_vite(dir: &Path, name: &str) -> Result<String, String> {
        let package_json = serde_json::json!({
            "name": name,
            "private": true,
            "version": "0.1.0",
            "type": "module",
            "scripts": {
                "dev": "vite",
                "build": "tsc && vite build",
                "preview": "vite preview"
            },
            "dependencies": {
                "lucide-react": "^0.460.0",
                "motion": "^11.11.0",
                "react": "^18.3.1",
                "react-dom": "^18.3.1"
            },
            "devDependencies": {
                "@types/react": "^18.3.1",
                "@types/react-dom": "^18.3.1",
                "@vitejs/plugin-react": "^4.3.0",
                "autoprefixer": "^10.4.20",
                "postcss": "^8.4.40",
                "tailwindcss": "^3.4.10",
                "typescript": "^5.6.0",
                "vite": "^5.4.0"
            }
        });

        write_scaffold_file(
            dir.join("package.json"),
            serde_json::to_string_pretty(&package_json).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;

        let tsconfig = serde_json::json!({
            "compilerOptions": {
                "target": "ES2020",
                "useDefineForClassFields": true,
                "lib": ["ES2020", "DOM", "DOM.Iterable"],
                "module": "ESNext",
                "skipLibCheck": true,
                "moduleResolution": "bundler",
                "allowImportingTsExtensions": true,
                "resolveJsonModule": true,
                "isolatedModules": true,
                "noEmit": true,
                "jsx": "react-jsx",
                "strict": true
            },
            "include": ["src"]
        });
        write_scaffold_file(
            dir.join("tsconfig.json"),
            serde_json::to_string_pretty(&tsconfig).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;

        let vite_config = "import { defineConfig } from 'vite';\nimport react from '@vitejs/plugin-react';\n\nexport default defineConfig({\n  plugins: [react()],\n});\n";
        write_scaffold_file(dir.join("vite.config.ts"), vite_config).map_err(|e| e.to_string())?;

        let index_html = format!(
            "<!doctype html>\n<html lang=\"en\">\n  <head>\n    <meta charset=\"UTF-8\" />\n    <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\" />\n    <title>{}</title>\n  </head>\n  <body class=\"bg-[#0d0f12] text-white\">\n    <div id=\"root\"></div>\n    <script type=\"module\" src=\"/src/main.tsx\"></script>\n  </body>\n</html>\n",
            name
        );
        write_scaffold_file(dir.join("index.html"), index_html).map_err(|e| e.to_string())?;

        let gitignore = "node_modules\ndist\n*.tsbuildinfo\n.env\n";
        write_scaffold_file(dir.join(".gitignore"), gitignore).map_err(|e| e.to_string())?;

        let src_dir = dir.join("src");
        fs::create_dir_all(&src_dir).map_err(|e| e.to_string())?;

        let main_tsx = "import React from 'react';\nimport ReactDOM from 'react-dom/client';\nimport App from './App.tsx';\nimport './index.css';\n\nReactDOM.createRoot(document.getElementById('root')!).render(\n  <React.StrictMode>\n    <App />\n  </React.StrictMode>,\n);\n";
        write_scaffold_file(src_dir.join("main.tsx"), main_tsx).map_err(|e| e.to_string())?;

        let app_tsx = "import { motion } from 'motion/react';\nimport { Sparkles } from 'lucide-react';\n\nexport default function App() {\n  return (\n    <main className=\"min-h-screen flex items-center justify-center p-6\">\n      <motion.div\n        initial={{ opacity: 0, y: 16 }}\n        animate={{ opacity: 1, y: 0 }}\n        className=\"p-8 rounded-2xl bg-white/[0.04] border border-white/10 text-center space-y-4 max-w-md\"\n      >\n        <Sparkles className=\"w-8 h-8 text-indigo-400 mx-auto\" />\n        <h1 className=\"text-2xl font-bold\">React-Bits Creative Workspace</h1>\n        <p className=\"text-sm text-white/60\">Animated motion components initialized.</p>\n      </motion.div>\n    </main>\n  );\n}\n";
        write_scaffold_file(src_dir.join("App.tsx"), app_tsx).map_err(|e| e.to_string())?;

        let index_css = "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n";
        write_scaffold_file(src_dir.join("index.css"), index_css).map_err(|e| e.to_string())?;

        let readme = format!("# {}\n\nReact + Vite + React-Bits animated creative workspace.\n\n```bash\npnpm install\npnpm dev\n```\n", name);
        write_scaffold_file(dir.join("README.md"), readme).map_err(|e| e.to_string())?;

        Ok(format!(
            "Successfully scaffolded React-Bits UI workspace at {}",
            dir.display()
        ))
    }

    fn scaffold_python_mcp(dir: &Path, name: &str) -> Result<String, String> {
        let main_py = format!(
            r#"# {} — Python MCP Agent Sidecar
import sys
import json
import asyncio

print("FRIDAY Python MCP Worker Started", file=sys.stderr)

async def main():
    while True:
        await asyncio.sleep(1)

if __name__ == "__main__":
    asyncio.run(main())
"#,
            name
        );

        write_scaffold_file(dir.join("main.py"), main_py).map_err(|e| e.to_string())?;
        write_scaffold_file(
            dir.join("requirements.txt"),
            "mcp>=1.0.0\npydantic>=2.0.0\nhttpx>=0.27.0\n",
        )
        .map_err(|e| e.to_string())?;
        write_scaffold_file(
            dir.join(".gitignore"),
            "__pycache__/\n*.pyc\n.venv/\nenv/\n",
        )
        .map_err(|e| e.to_string())?;

        let readme = format!("# {}\n\nPython MCP Autonomous Sidecar.\n\n```bash\npip install -r requirements.txt\npython main.py\n```\n", name);
        write_scaffold_file(dir.join("README.md"), readme).map_err(|e| e.to_string())?;

        Ok(format!(
            "Successfully scaffolded Python MCP Agent workspace at {}",
            dir.display()
        ))
    }

    fn scaffold_rust_tauri(dir: &Path, name: &str) -> Result<String, String> {
        let cargo_toml = format!(
            r#"[package]
name = "{}"
version = "0.1.0"
edition = "2021"

[dependencies]
serde = {{ version = "1.0", features = ["derive"] }}
serde_json = "1.0"
tokio = {{ version = "1.38", features = ["full"] }}
"#,
            name
        );

        write_scaffold_file(dir.join("Cargo.toml"), cargo_toml).map_err(|e| e.to_string())?;
        write_scaffold_file(dir.join(".gitignore"), "target/\nCargo.lock\n")
            .map_err(|e| e.to_string())?;

        let src_dir = dir.join("src");
        fs::create_dir_all(&src_dir).map_err(|e| e.to_string())?;
        write_scaffold_file(
            src_dir.join("main.rs"),
            "fn main() {\n    println!(\"FRIDAY Systems Worker initialized\");\n}\n",
        )
        .map_err(|e| e.to_string())?;

        let readme = format!(
            "# {}\n\nRust Desktop Systems Operator workspace.\n\n```bash\ncargo run\n```\n",
            name
        );
        write_scaffold_file(dir.join("README.md"), readme).map_err(|e| e.to_string())?;

        Ok(format!(
            "Successfully scaffolded Rust Systems workspace at {}",
            dir.display()
        ))
    }

    fn scaffold_generic_workspace(dir: &Path, name: &str) -> Result<String, String> {
        let readme = format!(
            "# {}\n\nProject workspace initialized by FRIDAY Desktop Operator.\n",
            name
        );
        write_scaffold_file(dir.join("README.md"), readme).map_err(|e| e.to_string())?;
        Ok(format!(
            "Successfully initialized generic workspace at {}",
            dir.display()
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch_directory(label: &str) -> PathBuf {
        let path =
            std::env::temp_dir().join(format!("friday-scaffold-{label}-{}", uuid::Uuid::now_v7()));
        fs::create_dir(&path).unwrap();
        path
    }

    fn remove_scratch_directory(path: &Path) {
        let resolved = fs::canonicalize(path).unwrap();
        assert!(resolved.starts_with(fs::canonicalize(std::env::temp_dir()).unwrap()));
        assert!(resolved
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("friday-scaffold-"));
        fs::remove_dir_all(resolved).unwrap();
    }

    #[test]
    fn test_scaffold_refuses_existing_project_without_changing_files() {
        let temp_dir = scratch_directory("collision");
        let project_dir = temp_dir.join("existing-app");
        fs::create_dir_all(project_dir.join("src")).unwrap();
        let package = b"{\"name\":\"keep-my-project\"}\n";
        let source = b"export const existingWork = true;\n";
        fs::write(project_dir.join("package.json"), package).unwrap();
        fs::write(project_dir.join("src/App.tsx"), source).unwrap();

        for target in [&temp_dir, &project_dir] {
            let result = ScaffoldEngine::scaffold_archetype(
                "react-bits-vite",
                "existing-app",
                &target.to_string_lossy(),
            );
            assert!(
                result.is_err(),
                "Existing project must be rejected: {result:?}"
            );
            assert_eq!(fs::read(project_dir.join("package.json")).unwrap(), package);
            assert_eq!(fs::read(project_dir.join("src/App.tsx")).unwrap(), source);
            assert!(!project_dir.join("README.md").exists());
        }

        remove_scratch_directory(&temp_dir);
    }

    #[test]
    fn test_scaffold_refuses_existing_empty_directory_or_file() {
        let temp_dir = scratch_directory("existing-targets");
        fs::create_dir(temp_dir.join("empty-app")).unwrap();
        fs::write(temp_dir.join("file-app"), b"Keep this file").unwrap();
        for name in ["empty-app", "file-app"] {
            let result =
                ScaffoldEngine::scaffold_archetype("generic", name, &temp_dir.to_string_lossy());
            assert!(
                result.is_err(),
                "Existing target must be rejected: {result:?}"
            );
        }
        assert_eq!(fs::read_dir(temp_dir.join("empty-app")).unwrap().count(), 0);
        assert_eq!(
            fs::read(temp_dir.join("file-app")).unwrap(),
            b"Keep this file"
        );
        remove_scratch_directory(&temp_dir);
    }

    #[test]
    fn test_scaffold_rejects_invalid_input_before_creating_directories() {
        let temp_dir = scratch_directory("validation");
        let target = temp_dir.join("uncreated-parent");
        for name in [
            "",
            " ",
            ".",
            "..",
            "../escape",
            r"..\escape",
            r"C:\escape",
            "/escape",
            r"\\server\share",
            "two/names",
            r"two\names",
            "trailing.",
            "trailing ",
            " leading",
            "name?",
            "line\nbreak",
            "null\0byte",
            "CON",
            "con.txt",
            "COM1.log",
            "LPT9",
            "NUL",
            "aux.md",
            "COM¹",
            "CONIN$",
        ] {
            let result =
                ScaffoldEngine::scaffold_archetype("generic", name, &target.to_string_lossy());
            assert!(
                result.is_err(),
                "Invalid name {name:?} must be rejected: {result:?}"
            );
            assert!(
                !target.exists(),
                "Invalid input must not create parent folders"
            );
        }
        let invalid_targets = [
            String::new(),
            " ".into(),
            temp_dir
                .join("uncreated-parent/../escape")
                .to_string_lossy()
                .into_owned(),
            temp_dir
                .join("uncreated-parent/bad?")
                .to_string_lossy()
                .into_owned(),
            temp_dir
                .join("uncreated-parent/NUL.txt")
                .to_string_lossy()
                .into_owned(),
        ];
        for invalid_target in invalid_targets {
            let result =
                ScaffoldEngine::scaffold_archetype("generic", "valid-name", &invalid_target);
            assert!(
                result.is_err(),
                "Invalid target must be rejected: {result:?}"
            );
            assert!(
                !target.exists(),
                "Invalid input must not create parent folders"
            );
        }
        assert_eq!(fs::read_dir(&temp_dir).unwrap().count(), 0);
        remove_scratch_directory(&temp_dir);
    }

    #[test]
    fn test_scaffold_supports_exact_destination_and_relative_path_conventions() {
        let temp_dir = scratch_directory("exact-target");
        let target = temp_dir.join("étude");
        let result =
            ScaffoldEngine::scaffold_archetype("generic", "étude", &target.to_string_lossy());
        assert!(
            result.is_ok(),
            "A fresh exact target must succeed: {result:?}"
        );
        assert!(target.join("README.md").exists());
        assert!(!target.join("étude").exists());

        let relative_target = Path::new("relative-parent").join("example");
        let expected = std::env::current_dir().unwrap().join(&relative_target);
        assert_eq!(
            scaffold_destination("example", "relative-parent").unwrap(),
            expected
        );
        assert_eq!(
            scaffold_destination("example", &relative_target.to_string_lossy()).unwrap(),
            expected
        );
        remove_scratch_directory(&temp_dir);
    }

    #[test]
    fn test_scaffold_concurrent_attempts_have_one_owner() {
        let temp_dir = scratch_directory("concurrent");
        let barrier = std::sync::Arc::new(std::sync::Barrier::new(2));
        let attempts: Vec<_> = (0..2)
            .map(|_| {
                let parent = temp_dir.clone();
                let start = barrier.clone();
                std::thread::spawn(move || {
                    start.wait();
                    ScaffoldEngine::scaffold_archetype(
                        "generic",
                        "single-owner",
                        &parent.to_string_lossy(),
                    )
                })
            })
            .collect();
        let results: Vec<_> = attempts
            .into_iter()
            .map(|attempt| attempt.join().unwrap())
            .collect();
        assert_eq!(results.iter().filter(|result| result.is_ok()).count(), 1);
        assert_eq!(results.iter().filter(|result| result.is_err()).count(), 1);
        assert_eq!(
            fs::read_to_string(temp_dir.join("single-owner/README.md")).unwrap(),
            "# single-owner\n\nProject workspace initialized by FRIDAY Desktop Operator.\n"
        );
        remove_scratch_directory(&temp_dir);
    }

    #[test]
    fn test_scaffold_file_collision_keeps_existing_file_and_partial_output() {
        let temp_dir = scratch_directory("file-collision");
        let existing_config = b"This file appeared after the destination was reserved.\n";
        fs::write(temp_dir.join("tsconfig.json"), existing_config).unwrap();

        // Simulate a file arriving between exclusive directory reservation and a later write.
        let result = ScaffoldEngine::scaffold_react_bits_vite(&temp_dir, "interrupted-app");
        assert!(result.is_err());
        assert_eq!(
            fs::read(temp_dir.join("tsconfig.json")).unwrap(),
            existing_config
        );
        assert!(
            temp_dir.join("package.json").exists(),
            "Keep already-created output for inspection"
        );
        assert!(!temp_dir.join("src").exists(), "Stop at the failed write");
        remove_scratch_directory(&temp_dir);
    }

    #[test]
    fn test_scan_desktop_repositories() {
        let repos = ScaffoldEngine::scan_desktop_repositories();
        // Should find repos on desktop or return empty without panicking
        assert!(repos
            .iter()
            .all(|r| !r.name.is_empty() && !r.path.is_empty()));
    }

    #[test]
    fn test_scaffold_better_t_stack() {
        let temp_dir = std::env::temp_dir().join(format!(
            "test_bts_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_millis()
        ));
        let res = ScaffoldEngine::scaffold_archetype(
            "better-t-stack",
            "test-bts-app",
            &temp_dir.to_string_lossy(),
        );
        assert!(res.is_ok());

        let target_dir = temp_dir.join("test-bts-app");
        assert!(target_dir.join("package.json").exists());
        assert!(target_dir.join("tsconfig.json").exists());
        assert!(target_dir.join("src").join("app").join("page.tsx").exists());
        assert!(target_dir
            .join("src")
            .join("server")
            .join("index.ts")
            .exists());
        assert!(target_dir.join("src").join("db").join("schema.ts").exists());

        // Cleanup
        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_scaffold_react_bits() {
        let temp_dir = std::env::temp_dir().join(format!(
            "test_rb_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_millis()
        ));
        let res = ScaffoldEngine::scaffold_archetype(
            "react-bits-vite",
            "test-rb-app",
            &temp_dir.to_string_lossy(),
        );
        assert!(res.is_ok());

        let target_dir = temp_dir.join("test-rb-app");
        assert!(target_dir.join("package.json").exists());
        assert!(target_dir.join("src").join("App.tsx").exists());

        let _ = fs::remove_dir_all(&temp_dir);
    }

    #[test]
    fn test_scaffold_python_mcp() {
        let temp_dir = std::env::temp_dir().join(format!(
            "test_mcp_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_millis()
        ));
        let res = ScaffoldEngine::scaffold_archetype(
            "python-mcp-agent",
            "test-mcp-app",
            &temp_dir.to_string_lossy(),
        );
        assert!(res.is_ok());

        let target_dir = temp_dir.join("test-mcp-app");
        assert!(target_dir.join("main.py").exists());
        assert!(target_dir.join("requirements.txt").exists());

        let _ = fs::remove_dir_all(&temp_dir);
    }
}
