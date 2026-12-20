// Package commands owns human-initiated writes within a single project transaction.
package commands

import "github.com/qymlxin/VibeOne/services/delivery/internal/domain"

type actor struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

func who(m domain.Member) actor { return actor{m.ID, m.Name} }

type record struct {
	ID        string `json:"id"`
	Version   int    `json:"version"`
	CreatedAt string `json:"createdAt"`
	UpdatedAt string `json:"updatedAt"`
}

type definition struct {
	Title       string   `json:"title"`
	Description string   `json:"description"`
	Criteria    []string `json:"criteria"`
	Priority    int      `json:"priority"`
	Owner       string   `json:"owner"`
	Due         string   `json:"due,omitempty"`
}

type requirement struct {
	record
	definition
	CreatedBy         actor      `json:"createdBy"`
	Stage             string     `json:"stage"`
	Designs           []design   `json:"designs"`
	Tasks             []task     `json:"tasks"`
	TaskSequence      int        `json:"taskSequence"`
	SubmittedBy       *actor     `json:"submittedBy,omitempty"`
	SubmittedRevision int        `json:"submittedRevision,omitempty"`
	Evidence          string     `json:"evidence,omitempty"`
	Decisions         []decision `json:"decisions"`
	Checks            []check    `json:"checks,omitempty"`
	Releases          []release  `json:"releases"`
}

type proposal struct {
	Solution   string `json:"solution"`
	Validation string `json:"validation"`
	Risks      string `json:"risks"`
}

type design struct {
	proposal
	Author        actor  `json:"author"`
	At            string `json:"at"`
	Revision      int    `json:"revision"`
	SubmittedPlan []task `json:"submittedPlan,omitempty"`
}

type assignment struct {
	Title            string   `json:"title"`
	Owner            string   `json:"owner"`
	Role             string   `json:"role"`
	Dependencies     []string `json:"dependencies"`
	CriterionIndices []int    `json:"criterionIndices,omitempty"`
}

type task struct {
	assignment
	ID          string `json:"id"`
	Status      string `json:"status"`
	Evidence    string `json:"evidence,omitempty"`
	CompletedBy *actor `json:"completedBy,omitempty"`
}

type check struct {
	Criterion int    `json:"criterion"`
	Verdict   string `json:"verdict"`
	Evidence  string `json:"evidence"`
	Actor     actor  `json:"actor"`
	At        string `json:"at"`
	Revision  int    `json:"revision"`
}

type acceptance struct {
	Criteria []string `json:"criteria"`
	Checks   []check  `json:"checks"`
}

type decision struct {
	Stage          string      `json:"stage"`
	Actor          actor       `json:"actor"`
	At             string      `json:"at"`
	Outcome        string      `json:"outcome"`
	Reason         string      `json:"reason"`
	Revision       int         `json:"revision"`
	DesignRevision int         `json:"designRevision,omitempty"`
	Evidence       string      `json:"evidence,omitempty"`
	Acceptance     *acceptance `json:"acceptance,omitempty"`
	ReleaseID      string      `json:"releaseId,omitempty"`
	Reopened       []string    `json:"reopened,omitempty"`
	PriorTasks     []task      `json:"priorTasks,omitempty"`
}

type release struct {
	Environment    string    `json:"environment"`
	Artifact       string    `json:"artifact"`
	Fallback       string    `json:"fallback"`
	Strategy       string    `json:"strategy"`
	ID             string    `json:"id"`
	CreatedBy      actor     `json:"createdBy"`
	At             string    `json:"at"`
	State          string    `json:"state"`
	Production     bool      `json:"production"`
	Delivery       string    `json:"delivery"`
	Checks         []string  `json:"checks"`
	Attempts       []attempt `json:"attempts"`
	Previous       string    `json:"previous,omitempty"`
	RollbackReason string    `json:"rollbackReason,omitempty"`
	RollbackBy     *actor    `json:"rollbackBy,omitempty"`
	Observed       string    `json:"observed,omitempty"`
	TargetRevision string    `json:"targetRevision"`
}

type attempt struct {
	ID         string `json:"id"`
	Action     string `json:"action"`
	State      string `json:"state"`
	At         string `json:"at"`
	Actor      actor  `json:"actor"`
	Evidence   string `json:"evidence,omitempty"`
	ReceivedAt string `json:"receivedAt,omitempty"`
	ReceivedBy *actor `json:"receivedBy,omitempty"`
}
