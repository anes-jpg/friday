import React from "react"
import { createRoot } from "react-dom/client"
import { DelphiTab } from "../../src/surfaces/console/DelphiTab"
import "../../src/styles/theme.css"
import "../../src/styles/operator-refinement.css"

createRoot(document.getElementById("root")!).render(<div className="friday-workspace h-screen flex flex-col"><DelphiTab /></div>)
